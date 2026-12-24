"""Simple STEP models (coloured boxes) from datasheet drawings, for parts KiCad has no model for."""
import sys,re,os
W=sys.argv[1]; KF='C:/Program Files/KiCad/10.0/share/kicad/footprints/'
class Step:
    def __init__(s,name): s.L=[]; s.name=name; s.sol=[]; s.sty=[]
    def a(s,t): s.L.append(t); return f'#{len(s.L)}'
    def pt(s,p): return s.a("CARTESIAN_POINT('',(%.4f,%.4f,%.4f))"%p)
    def d(s,v): return s.a("DIRECTION('',(%.1f,%.1f,%.1f))"%v)
    def ax(s,p,z,x): return s.a(f"AXIS2_PLACEMENT_3D('',{s.pt(p)},{s.d(z)},{s.d(x)})")
    def box(s,x0,y0,z0,x1,y1,z1,rgb):
        V=[(x,y,z) for z in(z0,z1) for x,y in((x0,y0),(x1,y0),(x1,y1),(x0,y1))]; v=[s.a(f"VERTEX_POINT('',{s.pt(p)})") for p in V]; E={}
        def edge(i,j):
            k=(min(i,j),max(i,j))
            if k not in E:
                a,b=V[k[0]],V[k[1]]; n=sum(abs(q-r) for q,r in zip(a,b)); u=tuple((r-q)/n for q,r in zip(a,b))
                c=s.a(f"LINE('',{s.pt(a)},{s.a(f'VECTOR({chr(39)*2},{s.d(u)},1.)')})"); E[k]=s.a(f"EDGE_CURVE('',{v[k[0]]},{v[k[1]]},{c},.T.)")
            return s.a(f"ORIENTED_EDGE('',*,*,{E[k]},{'.T.' if i<j else '.F.'})")
        F=[]
        for ids,z,x in(((0,3,2,1),(0,0,-1),(1,0,0)),((4,5,6,7),(0,0,1),(1,0,0)),((0,1,5,4),(0,-1,0),(1,0,0)),((1,2,6,5),(1,0,0),(0,1,0)),((2,3,7,6),(0,1,0),(1,0,0)),((3,0,4,7),(-1,0,0),(0,1,0))):
            lo=s.a("EDGE_LOOP('',(%s))"%','.join(edge(ids[i],ids[(i+1)%4]) for i in range(4))); b=s.a(f"FACE_OUTER_BOUND('',{lo},.T.)"); pl=s.a(f"PLANE('',{s.ax(V[ids[0]],z,x)})")
            F.append(s.a(f"ADVANCED_FACE('',({b}),{pl},.T.)"))
        so=s.a(f"MANIFOLD_SOLID_BREP('',{s.a('CLOSED_SHELL({0},({1}))'.format(chr(39)*2,','.join(F)))})"); s.sol.append(so)
        s.colour(so,rgb)
    def colour(s,so,rgb):
        c=s.a("COLOUR_RGB('',%.3f,%.3f,%.3f)"%rgb); q=s.a(f"FILL_AREA_STYLE('',({s.a(f'FILL_AREA_STYLE_COLOUR({chr(39)*2},{c})')}))"); q=s.a(f"SURFACE_STYLE_USAGE(.BOTH.,{s.a(f'SURFACE_SIDE_STYLE({chr(39)*2},({s.a(f'SURFACE_STYLE_FILL_AREA({q})')}))')})")
        s.sty.append(s.a(f"STYLED_ITEM('color',({s.a(f'PRESENTATION_STYLE_ASSIGNMENT(({q}))')}),{so})"))
    def prism(s,pts,axis,a,b,rgb):
        """Extrude a polygon along 'x', 'y' or 'z' from a to b. pts are the other two coordinates, in x, y, z order."""
        k='xyz'.index(axis); at=lambda p,h:tuple([*p[:k],h,*p[k:]]); n=len(pts)
        if (sum(p[0]*q[1]-q[0]*p[1] for p,q in zip(pts,pts[1:]+pts[:1]))>0)==(axis=='y'): pts=pts[::-1]
        a,b=min(a,b),max(a,b); V=[at(p,a) for p in pts]+[at(p,b) for p in pts]; v=[s.a(f"VERTEX_POINT('',{s.pt(p)})") for p in V]; E={}
        dr=lambda u:s.a("DIRECTION('',(%.6f,%.6f,%.6f))"%tuple(u))
        def unit(p,q): m=sum((d-c)**2 for c,d in zip(p,q))**.5; return [(d-c)/m for c,d in zip(p,q)]
        def edge(i,j):
            q=(min(i,j),max(i,j))
            if q not in E: E[q]=s.a(f"EDGE_CURVE('',{v[q[0]]},{v[q[1]]},{s.a('LINE({0},{1},{2})'.format(chr(39)*2,s.pt(V[q[0]]),s.a('VECTOR({0},{1},1.)'.format(chr(39)*2,dr(unit(V[q[0]],V[q[1]]))))))},.T.)")
            return s.a(f"ORIENTED_EDGE('',*,*,{E[q]},{'.T.' if i<j else '.F.'})")
        F=[]
        for f in [list(range(n))[::-1],list(range(n,2*n))]+[[i,(i+1)%n,(i+1)%n+n,i+n] for i in range(n)]:
            N=[sum(V[f[i]][(c+1)%3]*V[f[(i+1)%len(f)]][(c+2)%3]-V[f[i]][(c+2)%3]*V[f[(i+1)%len(f)]][(c+1)%3] for i in range(len(f))) for c in range(3)]
            lo=s.a("EDGE_LOOP('',(%s))"%','.join(edge(f[i],f[(i+1)%len(f)]) for i in range(len(f)))); bd=s.a(f"FACE_OUTER_BOUND('',{lo},.T.)")
            ax=s.a(f"AXIS2_PLACEMENT_3D('',{s.pt(V[f[0]])},{dr(unit((0,0,0),N))},{dr(unit(V[f[0]],V[f[1]]))})"); pl=s.a(f"PLANE('',{ax})"); F.append(s.a(f"ADVANCED_FACE('',({bd}),{pl},.T.)"))
        so=s.a(f"MANIFOLD_SOLID_BREP('',{s.a('CLOSED_SHELL({0},({1}))'.format(chr(39)*2,','.join(F)))})"); s.sol.append(so); s.colour(so,rgb)
    def save(s,path):
        n=s.name; ac=s.a("APPLICATION_CONTEXT('core data for automotive mechanical design processes')"); s.a(f"APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,{ac})")
        pr=s.a(f"PRODUCT('{n}','{n}','',({s.a(f'PRODUCT_CONTEXT({chr(39)*2},{ac},{chr(39)}mechanical{chr(39)})')}))"); s.a(f"PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,({pr}))")
        pd=s.a(f"PRODUCT_DEFINITION('design','',{s.a(f'PRODUCT_DEFINITION_FORMATION({chr(39)*2},{chr(39)*2},{pr})')},{s.a(f'PRODUCT_DEFINITION_CONTEXT({chr(39)}part definition{chr(39)},{ac},{chr(39)}design{chr(39)})')})"); ps=s.a(f"PRODUCT_DEFINITION_SHAPE('','',{pd})")
        l=s.a("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))"); a=s.a("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))"); o=s.a("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())"); u=s.a(f"UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),{l},'distance_accuracy_value','')")
        g=s.a(f"(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT(({u})) GLOBAL_UNIT_ASSIGNED_CONTEXT(({l},{a},{o})) REPRESENTATION_CONTEXT('',''))")
        sr=s.a(f"ADVANCED_BREP_SHAPE_REPRESENTATION('{n}',({','.join([s.ax((0,0,0),(0,0,1),(1,0,0))]+s.sol)}),{g})"); s.a(f"SHAPE_DEFINITION_REPRESENTATION({ps},{sr})"); s.a(f"MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',({','.join(s.sty)}),{g})")
        open(path,'w',newline='\n').write("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('simple model from the datasheet drawing'),'2;1');\nFILE_NAME('%s','2026-12-24T00:00:00',(''),(''),'models.py','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n%s\nENDSEC;\nEND-ISO-10303-21;\n"%(n,'\n'.join(f'#{i+1}={t};' for i,t in enumerate(s.L))))
GOLD=(.83,.68,.35); SN=(.75,.75,.76); BLK=(.1,.1,.1); WHT=(.93,.93,.9)
D=W+'/CustomParts/3dmodels/'
# XINGLIGHT XL-4020RGBC-2812B datasheet p11: 3.95 wide, 1.70 deep, 1.95 tall; light leaves on the side away from the pads (-y here, +y in STEP)
m=Step('XL-4020RGBC-2812B'); m.box(-1.975,-.85,0,1.975,.1,1.95,WHT); m.box(-1.975,.1,0,1.975,.8,1.95,WHT); m.box(-1.51,.8,.29,1.51,.85,1.66,(.95,.85,.35))
for x in(-1.275,-.425,.425,1.275): m.box(x-.205,-.87,-.01,x+.205,.1,.55,SN)
m.save(D+'XL-4020RGBC-2812B.step')
# SHOU HAN TS24CA drawing p1. y = 0 at the pegs, button towards -y; tip at -2.15, body front -0.90, body rear +1.35; STEP y is up
m=Step('TS24CA'); m.box(-2.05,-1.35,.02,2.05,.7,1.9,WHT); m.box(-2.25,.7,.02,2.25,.9,1.9,SN); m.box(-1,.9,.5,1,2.15,1.4,BLK)
for x in(-1,1):
    m.box(min(x*2.2,x*2.35),-.26,.0,max(x*2.2,x*2.35),.9,1.1,SN); m.box(x*1.675-.175,-1.5,0,x*1.675+.175,-.8,.12,SN); m.box(x*.85-.25,-.25,-.4,x*.85+.25,.25,.02,WHT)
m.save(D+'TS24CA.step')
# Littelfuse 451/453 datasheet: 6.10 x 2.69 x 2.69, caps about 1.4 long (estimate from the drawing)
m=Step('Littelfuse-NANO2-451'); m.box(-1.65,-1.27,.08,1.65,1.27,2.61,WHT); m.box(-3.05,-1.345,0,-1.65,1.345,2.69,SN); m.box(1.65,-1.345,0,3.05,1.345,2.69,SN); m.save(D+'Littelfuse-NANO2-451.step')
# TI RSE0010A (TS5A23159 datasheet p32): 1.5 x 2.0 x 0.55
m=Step('TI-RSE0010A'); m.box(-.75,-1,.02,.75,1,.55,BLK)
m.box(-.6,.72,.55,-.42,.9,.56,WHT)
for y in(-.75,-.25,.25,.75):
    h=.125 if abs(y)>.5 else .1; m.box(-.76,y-h,0,-.4,y+h,.12,SN); m.box(.4,y-h,0,.76,y+h,.12,SN)
for y in(-1,1): m.box(-.15,min(y*1.01,y*.6),0,.15,max(y*1.01,y*.6),.12,SN)
m.save(D+'TI-RSE0010A.step')
# Battery plugs for tools/export_stack.py. Same origin as Amass's XT30PW-M model, so that both need the same offset to be plugged together.
# x: "-" and the chamfered corners at -x. y: tip at -3, seated against the socket's mouth at -9. z: the board is at -z.
# XT30ULW-F, from its spec sheet 2025V0 (B version): 13.4 long, 11.0 wide, 7.6 thick; other sizes measured from the drawing's scale (about 0.05 mm).
# It comes in two versions with the same tip: B's wires leave towards the board (same side as the notch), A's away from it (drawing: china-amass.com/biao/419.html).
YEL=(.95,.80,.05); L=lambda v:-(v+3)
for ver,s in(('A',-1),('B',1)):
    m=Step('XT30ULW-F_'+ver)
    m.prism([(-4.34,-.87),(-3.36,-1.85),(-.75,-1.85),(-.75,-.5),(.75,-.5),(.75,-1.85),(4.04,-1.85),(4.34,-1.55),(4.34,1.55),(4.04,1.85),(-3.36,1.85),(-4.34,.87)],'y',L(0),L(5.99),YEL)
    def slab(w,z0,z1,c,l0,l1,low=True): m.prism([(x,s*z) for x,z in([(-w+c,z0),(w-c,z0),(w,z0+c)] if low else [(-w,z0),(w,z0)])+[(w,z1-c),(w-c,z1),(-w+c,z1),(-w,z1-c)]+([(-w,z0+c)] if low else [])],'y',L(l0),L(l1),YEL)
    def bx(x0,l0,z0,x1,l1,z1,c=YEL): m.box(x0,L(l0),min(s*z0,s*z1),x1,L(l1),max(s*z0,s*z1),c)
    slab(5.3,-2.8,2.8,.9,5.99,6.5); slab(5,-2.8,2.8,.9,6.5,8.9); slab(5.5,-1.2,2.8,.9,8.9,13.4,False)
    for k in(-1,1): m.prism([(x,s*z) for x,z in((k*3.87,-1.2),(k*5.5,-1.2),(k*5.5,-3.5),(k*4.2,-4.8),(k*3.87,-4.8))],'y',L(8.9),L(13.4),YEL); bx(k*2.5-.75,11.7,-2,k*2.5+.75,10.4,-1.2,GOLD)
    bx(-3.87,9.6,-4.8,3.87,8.9,-1.2); bx(-3.87,13.4,-4.8,3.87,12.7,-1.2); bx(-1.1,12.7,-4.8,1.1,9.6,-1.2)
    m.save(D+f'XT30ULW-F_{ver}.step')
# XT30U-F, straight: 12.4 long, 10.2 wide, 5.6 thick (Amass catalogue 2026-02, p9); the rest estimated from the ULW-F.
m=Step('XT30U-F')
m.prism([(-4.34,-.87),(-3.36,-1.85),(4.04,-1.85),(4.34,-1.55),(4.34,1.55),(4.04,1.85),(-3.36,1.85),(-4.34,.87)],'y',L(0),L(5.99),YEL)
m.prism([(-5.1,-1.6),(-3.9,-2.8),(4.3,-2.8),(5.1,-2),(5.1,2),(4.3,2.8),(-3.9,2.8),(-5.1,1.6)],'y',L(5.99),L(9.4),YEL)
for k in(-1,1): m.box(k*2.5-1,L(12.4),-1,k*2.5+1,L(9.4),1,GOLD)
m.save(D+'XT30U-F.step')
def fp(lib,name,model,off=(0,0,0),rot=(0,0,0)):
    t=open(KF+lib+'.pretty/'+name+'.kicad_mod',encoding='utf8').read(); i=t.index('(model "'); d=0
    for j in range(i,len(t)):
        d+=(t[j]=='(')-(t[j]==')')
        if d==0: break
    g=lambda v:' '.join('%g'%q for q in v)
    t=t[:i]+'(model "${KIPRJMOD}/CustomParts/3dmodels/%s"\n\t\t(offset\n\t\t\t(xyz %s)\n\t\t)\n\t\t(scale\n\t\t\t(xyz 1 1 1)\n\t\t)\n\t\t(rotate\n\t\t\t(xyz %s)\n\t\t)\n\t)'%(model,g(off),g(rot))+t[j+1:]
    open(W+'/CustomParts/CustomParts.pretty/'+name+'.kicad_mod','w',encoding='utf8',newline='\n').write(t)
fp('LED_SMD','LED_Xinglight_XL-4020RGBC-2812B_4x2mm_P0.85mm','XL-4020RGBC-2812B.step'); fp('Fuse','Fuse_Littelfuse-NANO2-451_453','Littelfuse-NANO2-451.step'); fp('Package_DFN_QFN','Texas_UQFN-10_1.5x2mm_P0.5mm','TI-RSE0010A.step')
fp('Connector_AMASS','AMASS_XT30PW-M_1x02_P2.50mm_Horizontal','Amass_XT30PW-M_pcb solder.stp',(-2.5,4,2.5),(0,0,180))
