"""Export the two boards as one STEP file, snapped apart and stacked as on the robot, for SolidWorks or other CAD.

    & "C:/Program Files/KiCad/10.0/bin/python.exe" tools/export_stack.py

Options: --out FILE   where to write (default: cad/STEP Files/Controller Boards Stacked.step)
         --gap MM     distance between the boards, the height of the printed spacers (default 5.5)
         --plug KIND   battery plug: A (default) or B for the XT30ULW-F with its wires up or down,
                       U for the straight XT30U-F, none for no plug
         --bare       boards only, without parts (small file, for sketching around)

It reads the saved board file and never changes it, so KiCad can stay open; save the board first. The control board is
at the bottom. Origin: the centre of the control board (where the IMU is), on its underside. +Y is the robot's front
(headlights), +X its right, +Z up, in millimetres.
"""
import argparse,os,re,shutil,subprocess,sys,tempfile
import pcbnew

HERE=os.path.dirname(os.path.abspath(__file__)); PROJECT=os.path.dirname(HERE); REPO=os.path.dirname(os.path.dirname(PROJECT))
BOARD=os.path.join(PROJECT,'Controller Board S31.kicad_pcb'); MODELS=os.path.join(PROJECT,'CustomParts','3dmodels')
CLI=os.path.join(os.path.dirname(sys.executable),'kicad-cli.exe')
PLUGS={'A':'XT30ULW-F_A.step','B':'XT30ULW-F_B.step','U':'XT30U-F.step'}
SPLIT=83.0             # y of the middle of the snap-off gap on the panel (mm)
SIZE=(55.0,40.0)       # each board, checked below
EDGE=pcbnew.Edge_Cuts; mm=pcbnew.ToMM; iu=pcbnew.FromMM

def outline(board):
    """The board's outer edge as x1, y1, x2, y2, from the lines and arcs on Edge.Cuts."""
    boxes=[]
    for d in board.GetDrawings():
        if d.GetLayer()!=EDGE: continue
        pts=[d.GetStart(),d.GetEnd()]+([d.GetArcMid()] if d.GetShape()==pcbnew.SHAPE_T_ARC else [])
        boxes+=[(mm(p.x),mm(p.y)) for p in pts]
    return min(p[0] for p in boxes),min(p[1] for p in boxes),max(p[0] for p in boxes),max(p[1] for p in boxes)

def half(path,power):
    """Save one of the two boards on its own, without the snap-off tabs. Returns its outline."""
    b=pcbnew.LoadBoard(BOARD); mine=lambda y:(y<SPLIT)==power; ends=[]
    for f in list(b.GetFootprints()):
        if 'MouseBite' in f.GetFPID().GetUniStringLibId() or not mine(mm(f.GetPosition().y)): b.Delete(f)
    for t in list(b.GetTracks()):
        if not mine(mm(t.GetPosition().y)): b.Delete(t)
    for z in list(b.Zones()): b.Delete(z)
    edges=[d for d in b.GetDrawings() if d.GetLayer()==EDGE]
    for d in list(b.GetDrawings()):
        if d.GetLayer()!=EDGE or not mine(mm(d.GetBoundingBox().GetCenter().y)): b.Delete(d)
    x1,y1,x2,y2=outline(b); joint=y2 if power else y1      # the edge the tabs were on
    for d in list(b.GetDrawings()):                        # close the gaps the tabs left; a cut-out in the edge stays
        a,c=d.GetStart(),d.GetEnd()
        if d.GetShape()==pcbnew.SHAPE_T_SEGMENT and all(abs(mm(p.y)-joint)<.01 for p in(a,c)): b.Delete(d)
        elif d.GetShape()==pcbnew.SHAPE_T_ARC: ends+=[p for p in(a,c) if abs(mm(p.y)-joint)<.01]
    want=4 if power else 2                                 # the 2 corners, and the 2 sides of the battery plug's cut-out
    if len(ends)!=want: sys.exit(f'Expected {want} arc ends on the joined edge at y {joint:.2f}, found {len(ends)}: has the outline changed?')
    ends=sorted((pcbnew.VECTOR2I(p.x,p.y) for p in ends),key=lambda p:p.x)
    for p,q in zip(ends[::2],ends[1::2]):
        s=pcbnew.PCB_SHAPE(b,pcbnew.SHAPE_T_SEGMENT); s.SetLayer(EDGE); s.SetWidth(iu(.05)); s.SetStart(p); s.SetEnd(q); b.Add(s)
    if abs(x2-x1-SIZE[0])>.02 or abs(y2-y1-SIZE[1])>.02: sys.exit(f'Board is {x2-x1:.2f} x {y2-y1:.2f} mm, expected {SIZE[0]} x {SIZE[1]}: has the outline changed?')
    return b,(x1,y1,x2,y2)

def add_model(board,name,x,y,file,offset,like=None):
    """Put a STEP file on the board as a part's 3D model. like: a footprint whose place and model angle to copy."""
    f=pcbnew.FOOTPRINT(board); f.SetReference(name); m=pcbnew.FP_3DMODEL(); m.m_Filename=file.replace('\\','/')
    if like:
        src=like.Models()[0]; m.m_Offset=pcbnew.VECTOR3D(*offset); m.m_Rotation=src.m_Rotation; f.SetPosition(like.GetPosition()); board.Add(f); f.SetOrientation(like.GetOrientation())
    else:
        f.SetPosition(pcbnew.VECTOR2I(iu(x),iu(y))); m.m_Offset=pcbnew.VECTOR3D(*offset); board.Add(f)
    f.Models().append(m); f.SetAttributes(pcbnew.FP_THROUGH_HOLE)

def save(board,path):
    pcbnew.SaveBoard(path,board); t=open(path,encoding='utf8').read()
    open(path,'w',encoding='utf8',newline='\n').write(t.replace('${KIPRJMOD}',PROJECT.replace('\\','/')))

def step(pcb,out,centre,*extra):
    r=subprocess.run([CLI,'pcb','export','step','--force','--subst-models','--user-origin','%.4fx%.4fmm'%centre,*extra,'-o',out,pcb],capture_output=True,text=True)
    text=r.stdout+r.stderr; missing=re.findall(r'Could not add 3D model for (\S+?)\.?\s',text)
    if missing: print('  no 3D model for',', '.join(sorted(set(missing))))
    for line in text.splitlines():
        if any(w in line.lower() for w in('error','fail','cannot')): print('  KiCad:',line.strip())
    if not os.path.exists(out): sys.exit('KiCad wrote no STEP file:\n'+text)

def main():
    a=argparse.ArgumentParser(description=__doc__.split('\n')[0]); a.add_argument('--out',default=os.path.join(REPO,'cad','STEP Files','Controller Boards Stacked.step'))
    a.add_argument('--gap',type=float,default=5.5); a.add_argument('--plug',choices=list(PLUGS)+['none'],default='A'); a.add_argument('--bare',action='store_true'); o=a.parse_args()
    tmp=tempfile.mkdtemp(prefix='sbr_stack_')
    try:
        path=lambda n:os.path.join(tmp,n); mid=lambda e:((e[0]+e[2])/2,(e[1]+e[3])/2)
        top,e=half(BOARD,True); thick=mm(top.GetDesignSettings().GetBoardThickness())
        if o.plug!='none': add_model(top,'Battery_plug',0,0,os.path.join(MODELS,PLUGS[o.plug]),(-2.5,4,2.5),like=top.FindFootprintByReference('J3'))
        if o.bare:
            for f in list(top.GetFootprints()):
                if f.GetReference()!='Battery_plug': f.Models().clear()
        print('Power board...'); save(top,path('Power board.kicad_pcb')); step(path('Power board.kicad_pcb'),path('Power board.step'),mid(e))
        low,e=half(BOARD,False); c=mid(e)
        if o.bare:
            for f in low.GetFootprints(): f.Models().clear()
        add_model(low,'Power_board',*c,path('Power board.step'),(0,0,o.gap))   # KiCad measures this from the top of the control board
        print('Control board and stack...'); save(low,path('Controller Boards Stacked.kicad_pcb')); step(path('Controller Boards Stacked.kicad_pcb'),path('Controller Boards Stacked.step'),c)
        os.makedirs(os.path.dirname(os.path.abspath(o.out)),exist_ok=True); shutil.copyfile(path('Controller Boards Stacked.step'),o.out)
        print(f'Wrote {o.out} ({os.path.getsize(o.out)/1e6:.1f} MB): boards {thick:.2f} mm thick, {o.gap:g} mm apart')
    finally: shutil.rmtree(tmp,ignore_errors=True)
if __name__=='__main__': main()
