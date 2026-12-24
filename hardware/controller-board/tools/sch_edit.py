"""Edit KiCad 10 schematics from Python: move parts, draw wires, labels, power symbols and boxes.

    from sch_edit import *
    r = R('control_board.kicad_sch', 'CustomParts/CustomParts.kicad_sym', instance_path, first_power_number)
    r.put('R1', x, y, rot); r.w((x1, y1), (x2, y2)); r.lab('NET', x, y); r.up(x, y, '+3V3'); r.gnd(x, y, 'GND')
    r.finish()      # adds junctions, renumbers power symbols, saves

Positions are in units of 1.27 mm (KiCad's 50 mil grid). instance_path is the path in any symbol's
(instances) block. Work on a copy, then prove the result with compare_netlists.py, ERC and a rendered image.
"""

import re,uuid,copy
class Q(str): pass           # quoted token
TOK=re.compile(r'"(?:[^"\\]|\\.)*"|\|[^|]*\||[()]|[^\s()]+')
def parse(s):
    st=[[]]
    for m in TOK.finditer(s):
        t=m[0]
        if t=='(': st.append([])
        elif t==')': x=st.pop(); st[-1].append(x)
        elif t[0]=='"': st[-1].append(Q(t[1:-1]))
        else: st[-1].append(t)
    return st[0][0]
def dump(n,d=0):
    if not isinstance(n,list): return f'"{n}"' if isinstance(n,Q) else n
    if any(isinstance(x,list) for x in n):
        o='('; first=True
        for x in n:
            if isinstance(x,list): o+='\n'+'\t'*(d+1)+dump(x,d+1)
            else: o+=('' if first else ' ')+dump(x)
            first=False
        return o+'\n'+'\t'*d+')'
    return '('+' '.join(dump(x) for x in n)+')'
def kids(n,k): return [x for x in n if isinstance(x,list) and x and x[0]==k]
def kid(n,k): r=kids(n,k); return r[0] if r else None
def prop(n,k):
    for p in kids(n,'property'):
        if p[1]==k: return p
uid=lambda:['uuid',Q(uuid.uuid4())]
f=lambda v:('%.4f'%v).rstrip('0').rstrip('.') if v else '0'
class Libs:
    def __init__(s,paths): s.p=paths; s.c={}
    def raw(s,lib,name):
        if lib not in s.c: s.c[lib]=parse(open(s.p(lib),encoding='utf8').read())
        for x in kids(s.c[lib],'symbol'):
            if x[1]==name: return x
        raise KeyError((lib,name))
    def flat(s,lib,name):
        x=copy.deepcopy(s.raw(lib,name)); e=kid(x,'extends')
        if e:
            par=s.flat(lib,e[1]); old=e[1]
            for p in kids(x,'property'):
                q=prop(par,p[1])
                if q is not None: par[par.index(q)]=p
                else: par.insert(3,p)
            for u in kids(par,'symbol'): u[1]=Q(u[1].replace(old,name,1))
            x=par; x[1]=Q(name)
        return x
    def embed(s,lib,name):
        x=s.flat(lib,name); x[1]=Q(lib+':'+name); return x
def pins(sym):
    o={}
    for u in kids(sym,'symbol'):
        for p in kids(u,'pin'):
            a=kid(p,'at'); o[str(kid(p,'number')[1])]=(float(a[1]),float(a[2]),int(float(a[3])))
    return o
def xf(px,py,rot):          # lib (y up) -> sheet offset (y down)
    for _ in range(rot//90): px,py=-py,px
    return px,-py
class Sheet:
    def __init__(s,path,libs,proj,ipath):
        s.path=path; s.t=parse(open(path,encoding='utf8').read()); s.L=libs; s.proj=proj; s.ip=ipath; s.npwr=900
    def lib(s,lid,refresh=False):
        ls=kid(s.t,'lib_symbols')
        for x in kids(ls,'symbol'):
            if x[1]==lid:
                if not refresh: return x
                ls.remove(x)
        x=s.L.embed(*lid.split(':')); ls.append(x); return x
    def add(s,n): s.t.insert(next((i for i,x in enumerate(s.t) if isinstance(x,list) and x[0]=='sheet_instances'),len(s.t)-0 if not kid(s.t,'embedded_fonts') else s.t.index(kid(s.t,'embedded_fonts'))),n)
    def wire(s,*pts):
        for a,b in zip(pts,pts[1:]): s.add(['wire',['pts',['xy',f(a[0]),f(a[1])],['xy',f(b[0]),f(b[1])]],['stroke',['width','0'],['type','default']],uid()])
    def junction(s,x,y): s.add(['junction',['at',f(x),f(y)],['diameter','0'],['color','0','0','0','0'],uid()])
    def nc(s,x,y): s.add(['no_connect',['at',f(x),f(y)],uid()])
    def label(s,name,x,y,ang):
        s.add(['label',Q(name),['at',f(x),f(y),str(ang)],['effects',['font',['size','1.27','1.27']],['justify']+(['left'] if ang in(0,90) else ['right'])+['bottom']],uid()])
    def text(s,t,x,y,size=1.27,bold=False):
        s.add(['text',Q(t),['exclude_from_sim','no'],['at',f(x),f(y),'0'],['effects',['font',['size',str(size),str(size)]]+([['thickness',f(size*.4)],['bold','yes']] if bold else []),['justify','left']],uid()])
    def box(s,x1,y1,x2,y2,title):
        s.add(['rectangle',['start',f(x1),f(y1)],['end',f(x2),f(y2)],['stroke',['width','0.635'],['type','solid']],['fill',['type','none']],uid()]); s.text(title,x1+2,y1+4.5,2.54,True)
    def sym(s,lid,ref,val,x,y,rot=0,fp='',extra={},ds='~',rpos=None,vpos=None,hide_val=False,bom=True):
        L=s.lib(lid); pw=ref.startswith('#')
        n=['symbol',['lib_id',Q(lid)],['at',f(x),f(y),str(rot)],['unit','1'],['body_style','1'],['exclude_from_sim','no'],['in_bom','yes' if bom else 'no'],['on_board','yes'],['in_pos_files','yes'],['dnp','no'],uid()]
        rpos=rpos or (2.54,-1.27); vpos=vpos or (2.54,1.27); pa='90' if rot in(90,270) else '0'
        def P(k,v,dx,dy,hide,just='left'):
            e=['effects',['font',['size','1.27','1.27']]]
            if just: e.append(['justify',just])
            q=['property',Q(k),Q(v),['at',f(x+dx),f(y+dy),pa]]+([['hide','yes']] if hide else [])+[['show_name','no'],['do_not_autoplace','no'],e]
            return q
        jr=None if pw else ('left'); 
        n+=[P('Reference',ref,*rpos,pw,jr),P('Value',val,*vpos,hide_val,None if pw else jr),P('Footprint',fp,0,0,True,None),P('Datasheet',ds,0,0,True,None),P('Description','',0,0,True,None)]
        d=prop(L,'Description'); prop(n,'Description')[2]=Q(d[2] if d else '')
        for k,v in extra.items(): n.append(P(k,v,0,0,True,None))
        for num in pins(L): n.append(['pin',Q(num),uid()])
        n.append(['instances',['project',Q(s.proj),['path',Q(s.ip),['reference',Q(ref)],['unit','1']]]])
        s.add(n); return {k:((round(x+xf(a,b,rot)[0],4),round(y+xf(a,b,rot)[1],4)),(c+180+rot)%360) for k,(a,b,c) in pins(L).items()}
    def power(s,name,x,y,d):   # d = outward direction, degrees CCW from +x
        s.npwr+=1; gnd=name in('GND','GNDPWR'); lid='power:'+(name if name in('GND','GNDPWR','+3V3','+5V') else {'V_BAT':'VBUS','V_IN':'VD','V_M':'VD'}.get(name,'+5V' if '5V' in name else '+3V3'))
        rot={90:0,180:90,270:180,0:270}[d]
        if gnd: rot=(rot+180)%360
        off={90:(0,-3.6),270:(0,3.6),0:(1.9,0),180:(-1.9,0)}[d]
        if gnd: off={90:(0,-4.4),270:(0,4.4),0:(2.6,0),180:(-2.6,0)}[d]
        if d in(0,180): h=(3.4 if gnd else 2.9)+len(name)*.55; off=(h if d==0 else -h,0)
        s.sym(lid,f'#PWR{s.npwr:04d}',name,x,y,rot,ds='',rpos=(0,3),vpos=off)
        v=prop(s.t[s.lastidx()],'Value')
        if d in (0,180): kid(v,'at')[3]='90'
    def lastidx(s): return max(i for i,x in enumerate(s.t) if isinstance(x,list) and x[0]=='symbol')
    def flag(s,x,y,rot=0):
        s.npwr+=1; s.sym('power:PWR_FLAG',f'#FLG{s.npwr:04d}','PWR_FLAG',x,y,rot,rpos=(0,-2),vpos=(0,-3.8))
    def net(s,pin,name,stub=2.54,power=False):
        (x,y),d=pin
        if name is None: s.nc(x,y); return
        dx,dy={0:(1,0),90:(0,-1),180:(-1,0),270:(0,1)}[d]; e=(round(x+dx*stub,4),round(y+dy*stub,4))
        if stub: s.wire((x,y),e)
        if power: s.power(name,*e,d)
        else: s.label(name,*e,d)
    def find(s,ref): return next(x for x in kids(s.t,'symbol') if prop(x,'Reference')[2]==ref)
    def rm_at(s,kind,x,y):
        for n in kids(s.t,kind):
            a=kid(n,'at')
            if abs(float(a[1])-x)<.01 and abs(float(a[2])-y)<.01: s.t.remove(n); return n
        raise KeyError((kind,x,y))
    def save(s): open(s.path,'w',encoding='utf8',newline='\n').write(dump(s.t)+'\n')
def setp(sym,k,v):
    p=prop(sym,k)
    if p is None:
        a=kid(sym,'at'); i=max(sym.index(q) for q in kids(sym,'property'))
        sym.insert(i+1,['property',Q(k),Q(v),['at',a[1],a[2],'0'],['hide','yes'],['show_name','no'],['do_not_autoplace','no'],['effects',['font',['size','1.27','1.27']]]])
    else: p[2]=Q(v)
U=1.27
def pins(sym):
    o={}
    for u in kids(sym,'symbol'):
        if u[1].endswith('_2'): continue
        for p in kids(u,'pin'):
            a=kid(p,'at'); o[str(kid(p,'number')[1])]=(float(a[1]),float(a[2]),int(float(a[3])))
    return o
KS="C:/Program Files/KiCad/10.0/share/kicad/symbols/"
class R:
    def __init__(s,path,cp,ip,base):
        s.s=Sheet(path,Libs(lambda l:cp if l=='CustomParts' else KS+l+'.kicad_sym'),'Controller Board S31',ip); s.s.npwr=base+5000; s.base=base; s.t=s.s.t
        s.lp={x[1]:pins(x) for x in kids(kid(s.t,'lib_symbols'),'symbol')}
    def pos(s,n):
        if n[0]=='wire': return [(float(q[1])/U,float(q[2])/U) for q in kids(kid(n,'pts'),'xy')]
        if n[0]=='rectangle': return [(float(kid(n,k)[1])/U,float(kid(n,k)[2])/U) for k in('start','end')]
        a=kid(n,'at'); return [(float(a[1])/U,float(a[2])/U)]
    def inside(s,n,b): return all(b[0]<=x<=b[2] and b[1]<=y<=b[3] for x,y in s.pos(n))
    def items(s,b,parts=False):
        return [n for n in s.t if isinstance(n,list) and n[0] in('wire','junction','label','no_connect','text','rectangle','symbol') and s.inside(n,b) and (n[0]!='symbol' or parts or prop(n,'Reference')[2][0]=='#')]
    def clear(s,*b):
        for n in s.items(b): s.t.remove(n)
    def shift(s,b,dx,dy):
        dx*=U;dy*=U
        def mv(q): q[1]=f(float(q[1])+dx); q[2]=f(float(q[2])+dy)
        for n in s.items(b,True):
            if n[0]=='wire': [mv(q) for q in kids(kid(n,'pts'),'xy')]
            elif n[0]=='rectangle': mv(kid(n,'start')); mv(kid(n,'end'))
            else:
                mv(kid(n,'at'))
                if n[0]=='symbol': [mv(kid(p,'at')) for p in kids(n,'property')]
    def pinsof(s,y):
        lid=(kid(y,'lib_name') or kid(y,'lib_id'))[1]
        if lid not in s.lp: s.lp={x[1]:pins(x) for x in kids(kid(s.t,'lib_symbols'),'symbol')}
        a=kid(y,'at'); m=kid(y,'mirror'); o={}
        for k,(px,py,_) in s.lp[lid].items():
            dx,dy=xf(px,py,int(a[3]))
            if m: dx,dy=(-dx,dy) if m[1]=='y' else (dx,-dy)
            o[k]=(round((float(a[1])+dx)/U,3),round((float(a[2])+dy)/U,3))
        return o
    def put(s,ref,x,y,rot=0,r=(2,-.8),v=(2,.8),j='left',mir=None):
        n=s.s.find(ref); a=kid(n,'at'); a[1],a[2],a[3]=f(x*U),f(y*U),str(rot)
        m=kid(n,'mirror')
        if m: n.remove(m)
        if mir: n.insert(n.index(a)+1,['mirror',mir])
        for p in kids(n,'property'):
            q=kid(p,'at'); d={'Reference':r,'Value':v}.get(p[1],(0,0)); q[1],q[2],q[3]=f((x+d[0])*U),f((y+d[1])*U),'90' if rot in(90,270) else '0'
            if p[1] in('Reference','Value'):
                e=kid(p,'effects'); [e.remove(k) for k in kids(e,'justify')]
                if j: e.append(['justify',j])
        return s.pinsof(n)
    def h(s,ref,x,y,**k): return s.put(ref,x,y,90,(0,-1.9),(0,1.9),None,**k)   # part lying flat, pin 1 left
    def w(s,*p): s.s.wire(*[(round(a*U,4),round(b*U,4)) for a,b in p])
    def lab(s,n,x,y,a=0): s.s.label(n,x*U,y*U,a)
    def pw(s,n,x,y,d=90): s.s.power(n,x*U,y*U,d)
    def flag(s,x,y): s.s.flag(x*U,y*U)
    def nc(s,x,y): s.s.nc(x*U,y*U)
    def box(s,a,b,c,d,t): s.s.box(a*U,b*U,c*U,d*U,t)
    def text(s,t,x,y): s.s.text(t,x*U,y*U)
    def gnd(s,x,y,n,l=2): s.w((x,y),(x,y+l)); s.pw(n,x,y+l,270)
    def up(s,x,y,n,l=2): s.w((x,y),(x,y-l)); s.pw(n,x,y-l,90)
    def split_wires(s):
        """Split wires at junctions, as KiCad's editor does. Other tools may drop a junction on an unbroken wire."""
        J=[s.pos(n)[0] for n in kids(s.t,'junction')]; n=0
        for w in kids(s.t,'wire'):
            (x1,y1),(x2,y2)=s.pos(w)
            if x1!=x2 and y1!=y2: continue
            on=sorted({(round(x,3),round(y,3)) for x,y in J if min(x1,x2)-.01<=x<=max(x1,x2)+.01 and min(y1,y2)-.01<=y<=max(y1,y2)+.01 and min(abs(x-x1)+abs(y-y1),abs(x-x2)+abs(y-y2))>.05})
            if not on: continue
            s.t.remove(w); p=sorted([(x1,y1),*on,(x2,y2)]); s.w(*p); n+=1
        return n
    def finish(s):
        W=[[(round(a,2),round(b,2)) for a,b in s.pos(n)] for n in kids(s.t,'wire')]; P=[]
        for y in kids(s.t,'symbol'): P+=set((round(a,2),round(b,2)) for a,b in s.pinsof(y).values())
        J={tuple(round(c,2) for c in s.pos(n)[0]) for n in kids(s.t,'junction')}
        for p in {q for w in W for q in w}|set(P):
            c=P.count(p)
            for a,b in W:
                if p in(a,b): c+=1
                elif (a[0]==b[0]==p[0] and min(a[1],b[1])<p[1]<max(a[1],b[1])) or (a[1]==b[1]==p[1] and min(a[0],b[0])<p[0]<max(a[0],b[0])): c+=2
            if c>=3 and p not in J: s.s.junction(p[0]*U,p[1]*U)
        s.split_wires()
        i=s.base
        for n in kids(s.t,'symbol'):
            r=prop(n,'Reference')
            if r[2][0]=='#':
                i+=1; r[2]=Q(r[2][:4]+f'{i:04d}')
                for q in kids(kid(n,'instances'),'project'):
                    for z in kids(q,'path'): kid(z,'reference')[1]=r[2]
        s.s.save()
