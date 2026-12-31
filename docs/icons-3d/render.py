# Renders the 3D topic shapes and chapter blocks (Blender as a module: pip install bpy)
# usage: python3 render.py <outdir> <size> [names...]
import bpy, sys, math, random
from math import sin,cos,pi,radians as rad
from mathutils import Vector as V, Matrix
HERE=__file__.rsplit('/',1)[0] if '/' in __file__ else '.'
OUT,SIZE=sys.argv[1],int(sys.argv[2]); ONLY=sys.argv[3:]
LAT='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'; HEB=HERE+'/fonts/Heebo.ttf'
cam=None; CAMR=None
def lin(h):
    h=h.lstrip('#'); c=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    return [x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in c]+[1]
_m={}
def mat(c,rough=.22,metal=0,alpha=1,emit=0,coat=.5):
    k=(c,rough,metal,alpha,emit,coat)
    if k in _m: return _m[k]
    m=bpy.data.materials.new(str(k)); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=lin(c); b.inputs['Roughness'].default_value=rough
    b.inputs['Metallic'].default_value=metal; b.inputs['Alpha'].default_value=alpha
    b.inputs['Coat Weight'].default_value=0 if metal else coat; b.inputs['Coat Roughness'].default_value=.08
    if emit: b.inputs['Emission Color'].default_value=lin(c); b.inputs['Emission Strength'].default_value=emit
    _m[k]=m; return m
def glass(c='#c9f2ff',lo=.03,hi=.85):
    k=('g',c,lo,hi)
    if k in _m: return _m[k]
    m=bpy.data.materials.new(str(k)); m.use_nodes=True; t=m.node_tree; n=t.nodes; l=t.links
    p=n['Principled BSDF']; p.inputs['Base Color'].default_value=lin(c); p.inputs['Roughness'].default_value=.05
    w=n.new('ShaderNodeLayerWeight'); w.inputs[0].default_value=.35
    r=n.new('ShaderNodeMapRange'); r.inputs['To Min'].default_value=lo; r.inputs['To Max'].default_value=hi
    l.new(w.outputs['Facing'],r.inputs['Value']); l.new(r.outputs[0],p.inputs['Alpha']); _m[k]=m; return m
def M(m): return m if not isinstance(m,str) else mat(m)
def fin(o,m,smooth=True):
    o.data.materials.append(M(m))
    if smooth and o.type=='MESH': 
        for p in o.data.polygons: p.use_smooth=True
    return o
def sph(p,r,m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=24,radius=r,location=p); return fin(bpy.context.object,m)
def cyl(a,b,r,m,bev=0,r2=None):
    a,b=V(a),V(b); d=b-a
    bpy.ops.mesh.primitive_cone_add(vertices=48,radius1=r,radius2=r if r2 is None else r2,depth=d.length,location=(a+b)/2,rotation=d.to_track_quat('Z','Y').to_euler())
    o=bpy.context.object
    if bev: bevel(o,bev)
    fin(o,m); 
    if not bev:
        for p in o.data.polygons: p.use_smooth=len(p.vertices)<=4
    return o
def bevel(o,w,s=4):
    b=o.modifiers.new('b','BEVEL'); b.width=w; b.segments=s; b.limit_method='ANGLE'; b.harden_normals=False; return o
def box(p,s,m,bev=.06,rot=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1,location=p,rotation=rot); o=bpy.context.object; o.scale=s
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); bevel(o,bev); return fin(o,m)
def mesh(vs,fs,m,smooth=True):
    d=bpy.data.meshes.new('m'); d.from_pydata(vs,[],fs); d.validate(); o=bpy.data.objects.new('m',d); bpy.context.collection.objects.link(o); return fin(o,m,smooth)
def lathe(pr,m,loc=(0,0,0),n=64,bend=None):
    vs=[];fs=[]
    for r,z in pr:
        for i in range(n):
            a=2*pi*i/n; x=r*cos(a); 
            if bend: x+=bend(z)
            vs.append((x+loc[0],r*sin(a)+loc[1],z+loc[2]))
    for j in range(len(pr)-1):
        for i in range(n): fs.append((j*n+i,j*n+(i+1)%n,(j+1)*n+(i+1)%n,(j+1)*n+i))
    return mesh(vs,fs,m)
def torus(p,R,r,m,rot=(0,0,0)):
    bpy.ops.mesh.primitive_torus_add(location=p,major_radius=R,minor_radius=r,rotation=rot,major_segments=96,minor_segments=16); return fin(bpy.context.object,m)
def tube(pts,r,m):
    c=bpy.data.curves.new('c','CURVE'); c.dimensions='3D'; c.bevel_depth=r; c.bevel_resolution=6; c.use_fill_caps=True
    s=c.splines.new('POLY'); s.points.add(len(pts)-1)
    for q,p in zip(s.points,pts): q.co=(*p,1)
    o=bpy.data.objects.new('c',c); bpy.context.collection.objects.link(o); c.materials.append(M(m)); return o
def arrow(pts,r,m,head=2.6,hl=5):
    pts=[V(p) for p in pts]; L=hl*r; end=pts[-1]; k=len(pts)-1
    while k>1 and (pts[k-1]-end).length<L: k-=1
    base=end-(end-pts[k-1]).normalized()*L
    tube(pts[:k]+[base],r,m); cyl(base,end,r*head,m,r2=.001)
def prism(pts,y,d,m,bev=.03):
    n=len(pts); vs=[(x,y-d/2,z) for x,z in pts]+[(x,y+d/2,z) for x,z in pts]
    fs=[tuple(range(n)),tuple(range(2*n-1,n-1,-1))]+[(i,i+n,(i+1)%n+n,(i+1)%n) for i in range(n)]
    o=mesh(vs,fs,m,False); 
    bpy.context.view_layer.objects.active=o; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(); bpy.ops.object.mode_set(mode='OBJECT')
    if bev: bevel(o,bev,3)
    return o
def text(s,p,size,m,font=LAT,ext=.03,bev=.012,rot=(pi/2,0,0)):
    c=bpy.data.curves.new('t','FONT'); c.body=s; c.font=bpy.data.fonts.load(font,check_existing=True); c.size=size
    c.extrude=ext; c.bevel_depth=bev; c.bevel_resolution=3; c.resolution_u=12
    o=bpy.data.objects.new('t',c); bpy.context.collection.objects.link(o); c.materials.append(M(m)); bpy.context.view_layer.update()
    bb=[V(b) for b in o.bound_box]; mid=(min(b.x for b in bb)+max(b.x for b in bb))/2,(min(b.y for b in bb)+max(b.y for b in bb))/2
    R=rot.to_matrix() if hasattr(rot,'to_matrix') and not isinstance(rot,tuple) else Matrix.Identity(3)
    if isinstance(rot,tuple):
        from mathutils import Euler; R=Euler(rot).to_matrix()
    o.rotation_euler=R.to_euler(); o.location=V(p)-R@V((mid[0],mid[1],0)); return o
def label(s,p,r,size,m='#ffffff',font=LAT):  # on a sphere, facing the camera
    d=CAMR.to_matrix()@V((0,0,1)); return text(s,V(p)+d*(r+.01),size,m,font=font,ext=.02,bev=.008,rot=CAMR)
def stick(a,b,m='#cbd5e1',r=.09): cyl(a,b,r,m)
def mol(at,bonds,r=.09,col='#cbd5e1'):
    for p,rr,c in at: sph(p,rr,c)
    for i,j,*k in bonds:
        a,b=V(at[i][0]),V(at[j][0])
        if k and k[0]==2:
            n=(b-a).cross(V((0,1,0))).normalized()*.13
            stick(a+n,b+n,col,r*.75); stick(a-n,b-n,col,r*.75)
        else: stick(a,b,col,r)
C,H,O_,N_='#3b4252','#f4f7fb','#ef3b3b','#3f6df5'; CL='#35c759'; NA='#9b5cf6'; I_='#8b3fd9'
STEEL=lambda:mat('#cfd8e3',.25,.9)
GOLD=lambda:mat('#f5b82e',.22,.75)
E_='#ffd21f'; NAVY='#10263a'
def drop(p,s,m):
    pr=[(max(.0005,1.25*sin(u)*sin(u/2)**1.3)*s,(cos(u)*1.25)*s) for u in [pi*i/40 for i in range(41)]]; return lathe(pr,m,p)
def beaker(liq=None,h=2.2,R=.95,lv=1.3,p=(0,0,0)):
    g=glass(); lathe([(.001,0),(R-.12,0),(R-.03,.04),(R,.14),(R,h-.1),(R+.09,h)],g,p); torus((p[0],p[1],p[2]+h),R+.08,.045,mat('#e6fbff',.1))
    r=R-.05; z=.05
    for c,t in (liq or []):
        lathe([(.001,z),(r-.08,z),(r,z+.08 if z<.1 else z),(r,t),(.001,t)],c,p); z=t
CH={}
def icon(yaw=20,pitch=18,pad=1.04):
    def d(f): CH[f.__name__]=(f,yaw,pitch,pad); return f
    return d
# ---------- chapter א
@icon(18,14)
def states():
    ice=glass('#8fdcff',.45,.95); box((-.75,0,.75),(1.5,1.5,1.5),ice,.16); box((-.75,0,.75),(.8,.8,.8),mat('#d8f5ff',.3,0,.55),.2)
    drop((.95,-.35,.62),.62,mat('#1e90ff',.08))
    for x,z,t in ((-1.2,2.35,-20),(.1,3.0,180),(1.35,2.05,25)):  # gas: separate water molecules
        o=V((x,-.2,z)); sph(o,.34,O_)
        for s in(-1,1): a=rad(t+s*52.2); sph(o+V((.36*sin(a),0,.36*cos(a))),.22,H)
@icon(12,16)
def materials():
    beaker([(mat('#1d8cf0',.1),.95),(mat('#ffc928',.1),1.6)])
@icon(28,24)
def lang1():
    for p,s,c in (((-.78,0,.7),'H','#38bdf8'),((.78,0,.7),'O','#ef4444'),((0,.1,2.1),'C','#475569')):
        box(p,(1.4,1.4,1.4),c,.16); text(s,(p[0],p[1]-.72,p[2]),1.15,'#ffffff')
@icon(0,8)
def lang2():
    def fl(x,y,s,h,c,b,e): 
        pr=[(max(.0005,s*sin(u)*sin(u/2)**1.1),h*(1+cos(u))/2) for u in [pi*i/40 for i in range(41)]]
        lathe(pr,mat(c,.35,0,1,e),(x,y,0),bend=lambda z:b*(z/h)**2*sin(z/h*3.2))
    fl(0,0,1.05,3.1,'#ff5a1f',.9,.25); fl(-.62,.05,.6,1.95,'#ff6a1f',-1.0,.25); fl(.66,.05,.55,1.65,'#ff4a1a',1.0,.25)
    fl(0,-.62,.68,1.85,'#ffb21a',.5,.35); fl(0,-1.0,.38,1.05,'#fff0a0',.2,.5)
@icon(0,14)
def balance():
    g=GOLD(); lathe([(.001,0),(.95,0),(.95,.12),(.3,.28),(.12,.45),(.1,2.9),(.001,2.95)],g); sph((0,0,3.0),.17,g); cyl((-1.3,0,2.75),(1.3,0,2.75),.085,g)
    for s in (-1,1):
        x=s*1.25; sph((x,0,2.75),.13,g)
        for a in (90,210,330): cyl((x,0,2.7),(x+1.0*cos(rad(a)),1.0*sin(rad(a)),1.15),.025,g)
        lathe([(.001,.9),(.65,.95),(1.03,1.15),(1.08,1.15),(.7,.88),(.001,.82)],g,(x,0,0))
    # 2H2 + O2 on the left, 2H2O on the right: equal atoms
    def h2(x,y,z): sph((x-.17,y,z),.26,H); sph((x+.17,y,z),.26,H)
    x=-1.25; h2(x-.44,-.5,1.3); h2(x+.44,-.5,1.3); sph((x-.27,.1,1.6),.42,O_); sph((x+.27,.1,1.6),.42,O_)
    def w(x,y,z):
        sph((x,y,z),.42,O_)
        for s in(-1,1): a=rad(52.2); sph((x+s*.43*sin(a),y,z+.43*cos(a)),.26,H)
    w(1.25-.52,-.35,1.36); w(1.25+.52,.1,1.42)
# ---------- chapter ב
@icon(0,50)
def atom():  # lithium-7: 3 protons, 4 neutrons, electrons 2+1
    ps=[(0,0,0)]+[(cos(a)*.42,sin(a)*.42,.0) for a in [0,2.09,4.19]]+[(cos(a)*.3,sin(a)*.3,.42) for a in [1.05,5.24]]+[(.1,.1,-.45)]
    for i,p in enumerate(ps): sph(p,.33,O_ if i in(1,4,2) else '#4b8dff')
    for R,n,ph in ((1.35,2,20),(2.15,1,-55)):
        torus((0,0,0),R,.05,mat('#7dd3fc',.2,0,1,.3))
        for k in range(n): a=rad(ph+360*k/max(n,1)); sph((R*cos(a),R*sin(a),0),.25,mat(E_,.2,0,1,.2))
@icon(-22,10)
def radio():
    cyl((0,.12,0),(0,-.12,0),1.6,mat('#ffd21f',.25),.09); r=.29
    k=mat('#15181f',.3); cyl((0,-.1,0),(0,-.2,0),r,k,.02)
    for c in (270,30,150):
        a=[rad(c-30+60*i/16) for i in range(17)]
        prism([(1.5*r*cos(t),1.5*r*sin(t)) for t in a]+[(4.75*r*cos(t),4.75*r*sin(t)) for t in a[::-1]],-.15,.12,k,.02)
@icon(-24,32)
def ptable():
    t=["n......g","mmsnnnng","mmmsnnng","mmmssnng"]; c={'m':'#3b9bff','s':'#22c98b','n':'#ff8a2b','g':'#a86bff'}
    for r,row in enumerate(t):
        for i,ch in enumerate(row):
            if ch!='.': box((i-3.5,-.0,(3-r)*1.35),(.9,.55,1.24),c[ch],.12)
@icon(0,12)
def ions():
    sph((-1.0,0,0),.72,NA); label('+',(-1.0,0,0),.72,1.0); sph((.85,0,.1),1.15,CL); label('−',(.85,0,.1),1.15,1.4)
@icon(0,10)
def radius():
    sph((0,0,0),1.5,glass('#ff9a3d',.32,1)); sph((0,0,0),.24,mat('#ff3b30',.25,0,1,.3)); 
    a=rad(28); arrow([(0,-.1,0),(1.5*cos(a),-.1,1.5*sin(a))],.075,mat('#ffffff',.3,0,1,.3)); 
@icon(0,12)
def ion():
    sph((-.5,0,-.3),1.15,'#ff7a1f'); a=rad(38); d=V((cos(a),0,sin(a))); c=V((-.5,0,-.3))
    arrow([c+d*1.1,c+d*2.05],.09,mat('#ffffff',.3,0,1,.2)); e=c+d*2.45; sph(e,.38,mat(E_,.2,0,1,.1)); label('−',e,.38,.6,NAVY)
    prism([(x*.62-1.75,z*.62+.75) for x,z in ((.2,1.5),(1.05,1.5),(.62,.6),(1.15,.6),(.0,-1.0),(.3,.15),(-.25,.15))],-.5,.22,mat('#ffe14a',.25,0,1,.35),.03)
# ---------- chapter ג
@icon(0,10)
def coval():  # H2: one shared pair
    for x,c in ((-.72,'#34d399'),(.72,'#22b8f0')): sph((x,0,0),1.12,glass(c,.24,.98)); sph((x*1.25,0,0),.24,mat('#ff5a4a',.25))
    for z in (-.21,.21): sph((0,-.1,z),.2,mat(E_,.2,0,1,.6))
@icon(0,10)
def polar():  # H–Cl
    sph((-1.05,0,-.05),.78,H); sph((.55,0,0),1.2,CL); label('δ+',(-1.18,0,-.05),.78,.72,'#d62f3a'); label('δ−',(.62,0,0),1.2,.95)
@icon(52,14)
def mol_():
    k=1.45/3**.5; R=Matrix.Rotation(rad(54.7356),3,V((1,-1,0)).normalized())  # one H straight up
    d=[R@(V(v)*k) for v in ((1,1,1),(1,-1,-1),(-1,1,-1),(-1,-1,1))]
    mol([((0,0,0),.6,C)]+[(p,.4,H) for p in d],[(0,i) for i in(1,2,3,4)],.11)
@icon(8,8)
def func():  # acetic acid
    c1=V((0,0,0)); c2=V((-1.5,0,0)); od=1.22*V((cos(rad(60)),0,sin(rad(60)))); oh=1.36*V((cos(rad(-60)),0,sin(rad(-60)))); h=oh+.97*V((cos(rad(13)),0,sin(rad(13))))
    hs=[c2+1.09*V((-1/3,.943*cos(rad(a)),.943*sin(rad(a)))) for a in(90,210,330)]
    mol([(c1,.4,C),(c2,.4,C),(od,.38,O_),(oh,.38,O_),(h,.26,H)]+[(p,.26,H) for p in hs],[(0,1),(0,2,2),(0,3),(3,4),(1,5),(1,6),(1,7)],.085)
@icon(0,12)
def vdw():  # two I2 molecules
    for x in(-1.15,1.15):
        for z in(-.62,.62): sph((x,0,z),.85,I_)
    for z in(-.62,.62):
        for s in(-1,0,1): sph((s*.32,-.8,z),.1,mat('#7df0ff',.3,0,1,.8))
@icon(0,10)
def hbond():  # O–H···O, linear
    # Donor
    o1=V((-1.55,0,-.45)); ax=V((cos(rad(18)),0,sin(rad(18)))); h1=o1+ax*.97; t=rad(18+104.5); h2=o1+.97*V((cos(t),0,sin(t))); o2=o1+ax*2.85
    hs=[o2+.97*(ax*cos(rad(55))+s*sin(rad(52.2))*V((-ax.z,0,ax.x))) for s in(-1,1)]
    mol([(o1,.66,O_),(h1,.42,H),(h2,.42,H),(o2,.66,O_)]+[(p,.42,H) for p in hs],[(0,1),(0,2),(3,4),(3,5)],.12)
    for k in(1.52,1.79,2.06): sph(o1+ax*k,.095,mat('#7df0ff',.3,0,1,.8))
@icon(20,14)
def atomeric():  # diamond unit cell fragment
    s=2.6; inn=[(1,1,1),(3,3,1),(3,1,3),(1,3,3)]; at=[];b=[]
    def add(p):
        if p not in at: at.append(p)
        return at.index(p)
    for q in inn:
        i=add(q)
        for d in((1,1,1),(1,-1,-1),(-1,1,-1),(-1,-1,1)): 
            t=tuple(q[k]-d[k] for k in range(3)); b.append((i,add(t)))
    mol([(V(p)*s/4,.27,'#5f7fa8') for p in at],b,.085,'#a9c4e4')
@icon(30,24)
def ionic():
    for x in(-1,0,1):
        for y in(-1,0,1):
            for z in(-1,0,1): sph((x,y,z),.62 if (x+y+z)%2 else .37,CL if (x+y+z)%2 else NA)
@icon(0,12)
def precip():
    g=glass(); a=[rad(-90+90*i/12) for i in range(13)]; R=.62
    lathe([(max(.001,R*cos(t)),R*sin(t)+R) for t in a]+[(R,3.3),(R+.1,3.4)],g); torus((0,0,3.4),R+.08,.05,mat('#e6fbff',.1)); r=.56
    lathe([(max(.001,r*cos(t)),r*sin(t)+R) for t in a]+[(r,1.0),(.001,1.12)],mat('#ffd400',.6,0,1,.3))
    lathe([(r,1.0),(r,2.35),(.001,2.35)],mat('#7fd0f5',.08,0,.55))
    random.seed(4)
    for i in range(11): an=random.random()*6.28; q=random.random()*.4; sph((q*cos(an),-abs(q*sin(an))-.1,1.25+random.random()*.95),.065,mat('#ffd400',.6))
# ---------- chapter ד
@icon(22,28)
def mole():
    w=mat('#3f7df0',.3); box((0,0,.1),(2.6,1.9,.2),w,.05)
    for y in(-.9,.9): box((0,y,.75),(2.6,.16,1.4),w,.06)
    for x in(-1.22,1.22): box((x,0,.75),(.16,1.9,1.4),w,.06)
    text('mol',(0,-.99,.74),1.05,'#ffffff')
    for x in(-.82,-.27,.27,.82):
        for y in(-.5,.03,.55): sph((x,y,1.32),.29,GOLD())
    for x in(-.52,.03,.55):
        for y in(-.2,.3): sph((x,y,1.72),.29,GOLD())
    sph((0,.05,2.1),.29,GOLD())
@icon(-24,16)
def stoich():
    box((0,0,0),(2.2,.45,3.0),mat('#33475f',.3),.18); box((0,-.22,.95),(1.8,.1,.72),mat('#b9f5d0',.2,0,1,.15),.05); text('2 : 1',(0,-.29,.95),.52,NAVY,ext=.01,bev=0)
    for r in range(4):
        for c in range(4):
            box((-.69+c*.46,-.25,.3-r*.46),(.36,.2,.34),'#ff9f1a' if c==3 else ('#f04a4a' if (r,c)==(0,0) else '#f1f5f9'),.06)
@icon(0,14)
def gas():
    st=STEEL(); R=1.1; lathe([(.001,0),(R,0),(R,2.7)],glass()); torus((0,0,2.7),R,.06,mat('#e6fbff',.1)); cyl((0,0,-.14),(0,0,.0),R+.12,st,.04)
    cyl((0,0,1.85),(0,0,2.15),R-.04,st,.04); cyl((0,0,2.1),(0,0,3.3),.14,st); cyl((0,0,3.25),(0,0,3.42),.55,'#ef4444',.05)
    for x,y,z in((-.6,-.4,.35),(.05,-.6,.75),(.65,-.3,.4),(-.35,-.3,1.35),(.55,-.4,1.35),(-.75,0,.95),(.1,.3,1.25)): sph((x,y,z),.17,mat('#ffb21a',.2,0,1,.3))
@icon(0,10)
def solutions():
    def pr(s,top): 
        q=[(.001,0),(.85*s,0)]+[(s*(.62+.6*cos(rad(a))),.62+.6*sin(rad(a))*(1 if a>0 else 1)) for a in range(-60,61,10)]
        q+=[(s*.62,1.42),(s*.36,1.72),(s*.24,1.95)]; return q+[(s*.24,t) for t in top]
    lathe(pr(1,[3.3])+[(.33,3.38)],glass()); lathe(pr(.95,[2.65])+[(.001,2.65)],mat('#1f8fff',.08,0,.92))
    torus((0,0,2.65),.25,.022,mat('#ffffff',.3,0,1,.4)); torus((0,0,3.38),.3,.045,mat('#e6fbff',.1)); cyl((0,0,3.36),(0,0,3.72),.2,'#ef4444',.04,r2=.27)
# ---------- chapter ה
@icon(-28,20)
def oxnum():
    for i,(s,c) in enumerate((('−1','#3f7df0'),('0','#94a3b8'),('+1','#ef4444'))):
        h=1.1+i*.75; x=(i-1)*1.25; box((x,0,h/2),(1.2,1.2,h),c,.09); text(s,(x,-.62,h-.52),.74,'#ffffff')
@icon(0,12)
def redoxid():
    sph((-1.2,0,-.35),.92,'#ef4444'); sph((1.2,0,-.35),.92,'#3f7df0'); 
    pt=[(-1.15+2.3*i/30,0,.72+.85*sin(pi*i/30)) for i in range(31)]; arrow(pt,.085,mat('#ffffff',.3,0,1,.2))
    e=(0,-.3,1.58); sph(e,.55,mat(E_,.2,0,1,.1)); label('e⁻',e,.55,.72,NAVY)
@icon(0,14)
def redoxbal():
    prism([(-.75,0),(.75,0),(0,1.15)],0,.9,GOLD(),.08); box((0,0,1.27),(4.3,.9,.2),'#e23d4b',.07)
    for x in(-1.65,-.95,.95,1.65): sph((x,0,1.72),.35,mat(E_,.2,0,1,.1)); label('−',(x,0,1.72),.35,.55,NAVY)
@icon(-16,14)
def metals():  # zinc strip in blue Cu2+ solution, copper deposit on the immersed part
    beaker([]); lathe([(.001,.05),(.82,.05),(.9,.13),(.9,1.45),(.001,1.45)],mat('#1f8fff',.08,0,.14))
    z=mat('#b9c4d0',.3,.85); box((.0,0,2.2),(.62,.13,1.65),z,.03); box((.0,0,.85),(.72,.2,1.15),mat('#a83c06',.55,0,1,.3),.07)
    random.seed(2)
    for i in range(26): sph((random.uniform(-.36,.36),-.1,random.uniform(.32,1.38)),random.uniform(.05,.09),mat('#c2500e',.55,0,1,.3))
# ---------- chapter ו
@icon(0,8)
def abbasic():
    drop((-1.0,0,0),1.05,mat('#f0383f',.1)); drop((1.0,0,0),1.05,mat('#2f74f5',.1)); label('H₃O⁺',(-1.0,0,-.38),1.0,.56); label('OH⁻',(1.0,0,-.38),1.0,.64)
@icon(0,10)
def ph():
    cs=['#e5232b','#ff7a1a','#ffd21f','#35c04a','#17a7a0','#2f6df0','#7a35d6']; n=len(cs)
    for i,c in enumerate(cs):
        a0=180-180*i/n-1.2; a1=180-180*(i+1)/n+1.2; a=[rad(a0+(a1-a0)*k/8) for k in range(9)]
        prism([(1.05*cos(t),1.05*sin(t)) for t in a]+[(1.9*cos(t),1.9*sin(t)) for t in a[::-1]],0,.42,c,.05)
    t=rad(128); w=mat('#ffffff',.25,0,1,.15); cyl((0,-.3,0),(1.5*cos(t),-.3,1.5*sin(t)),.12,w,r2=.02); cyl((0,-.45,0),(0,.1,0),.27,w,.05); text('pH',(0,-.05,-.78),.95,'#ffffff',ext=.1,bev=.03)
@icon(0,12)
def neutral():
    g=glass(); lathe([(.001,0),(1.0,0),(1.14,.1),(1.1,.26),(.36,1.62),(.34,2.05),(.42,2.12)],g); torus((0,0,2.12),.4,.045,mat('#e6fbff',.1))
    lathe([(.001,.04),(.96,.04),(1.08,.12),(1.04,.26),(.70,.88),(.001,.88)],mat('#ff3f9c',.08,0,.95))
    drop((0,0,2.42),.12,mat('#4cc9ff',.1)); lathe([(.05,2.72),(.09,3.0),(.24,3.2),(.24,3.75)],g); lathe([(.001,2.74),(.04,2.76),(.07,3.0),(.2,3.2),(.2,3.55),(.001,3.55)],mat('#4cc9ff',.08,0,.8)); cyl((-.32,0,3.08),(.32,0,3.08),.08,'#ef4444',.02); torus((0,0,3.75),.25,.03,mat('#e6fbff',.1))
# ---------- chapter ז
@icon(-16,14)
def enthalpy():  # exothermic profile
    w=mat('#dbe7f3',.3); arrow([(-1.9,0,-1.3),(-1.9,0,1.9)],.07,w); arrow([(-1.9,0,-1.3),(2.1,0,-1.3)],.07,w)
    f=lambda x:(.25 if x<0 else -.75)+(1.35 if x<0 else 2.35)*math.exp(-(x/.52)**2)
    ps=[(-1.55+3.2*i/80) for i in range(81)]; tube([(x,0,f(x)) for x in ps],.14,mat('#ffb21a',.2,0,1,.1)); sph((-1.55,0,f(-1.55)),.26,'#3f7df0'); sph((1.65,0,f(1.65)),.26,'#35c759')
    arrow([(1.65,0,.25),(1.65,0,-.45)],.075,mat('#ff4a3d',.3,0,1,.2))
@icon(0,10)
def hess():
    A,B,C_=V((-1.5,0,-.8)),V((1.5,0,-.8)),V((0,0,1.35))
    def ar(p,q,c): d=(q-p).normalized(); arrow([p+d*.55,q-d*.55],.09,mat(c,.3,0,1,.15))
    ar(A,B,'#ffb21a'); ar(A,C_,'#7dd3fc'); ar(C_,B,'#7dd3fc')
    for p,c,s in((A,'#3f7df0','A'),(B,'#35c759','B'),(C_,'#a86bff','C')): sph(p,.52,c); label(s,p,.52,.6)
# ---------- chapter ח
@icon(-20,12)
def rate():
    st=GOLD(); cyl((0,.25,0),(0,-.2,0),1.45,mat('#8b5cf6',.25),.1); cyl((0,-.15,0),(0,-.23,0),1.2,mat('#fbfdff',.35),.02)
    cyl((0,.02,1.4),(0,.02,1.75),.16,st); cyl((0,.02,1.7),(0,.02,2.0),.3,st,.06)
    a=rad(48); cyl((1.42*cos(a),.02,1.42*sin(a)),(1.8*cos(a),.02,1.8*sin(a)),.17,st,.04)
    for i in range(12): t=rad(30*i); L=.2 if i%3==0 else .1; cyl((1.06*cos(t),-.24,1.06*sin(t)),((1.06-L)*cos(t),-.24,(1.06-L)*sin(t)),.035,NAVY)
    n=17; prism([(0,0)]+[(.8*cos(rad(90-a)),.8*sin(rad(90-a))) for a in [i*75/n for i in range(n+1)]],-.25,.03,mat('#c9b5ff',.4),0)
    t=rad(15); cyl((0,-.3,0),(.9*cos(t),-.3,.9*sin(t)),.05,'#ef4444',r2=.02); cyl((0,-.2,0),(0,-.36,0),.12,'#ef4444',.02)
# ---------- chapter blocks
CC=dict(a=('א','#1fae52'),b=('ב','#f26a10'),c=('ג','#14b886'),d=('ד','#3d86f0'),e=('ה','#e22f35'),f=('ו','#e5509f'),g=('ז','#eda50c'),h=('ח','#8a5cf0'))
for k,(l,c) in CC.items():
    def f(l=l,c=c):
        box((0,0,0),(2,2,2),mat(c,.42,0,1,.06,.12),.3); text(l,(0,-1.06,0),2.45,mat('#ffffff',.25,0,1,.18),font=HEB,ext=.12,bev=.04)
    CH['ch_'+k]=(f,-24,18,1.03)

def render(name):
    global CAMR
    f,yaw,pitch,pad=CH[name]; bpy.ops.wm.read_factory_settings(use_empty=True); _m.clear(); sc=bpy.context.scene
    d=V((sin(rad(yaw))*cos(rad(pitch)),-cos(rad(yaw))*cos(rad(pitch)),sin(rad(pitch)))); CAMR=d.to_track_quat('Z','Y'); CAMR=CAMR.to_euler()
    f(); dg=bpy.context.evaluated_depsgraph_get(); dg.update(); inv=CAMR.to_matrix().transposed(); lo=V((1e9,)*3); hi=-lo
    for o in list(sc.objects):
        e=o.evaluated_get(dg); me=e.to_mesh()
        for v in me.vertices:
            q=inv@(o.matrix_world@v.co)
            for i in range(3): lo[i]=min(lo[i],q[i]); hi[i]=max(hi[i],q[i])
    mid=(lo+hi)/2; S=max(hi.x-lo.x,hi.y-lo.y)
    cd=bpy.data.cameras.new('c'); cd.type='ORTHO'; cd.ortho_scale=S*pad; co=bpy.data.objects.new('c',cd); sc.collection.objects.link(co); sc.camera=co
    co.rotation_euler=CAMR; mw=CAMR.to_matrix(); co.location=mw@V((mid.x,mid.y,hi.z+10)); ctr=mw@mid
    for off,en,sz,col in ((V((-1.1,1.5,1.6)),44,1.3,(1,.97,.92)),(V((1.7,.3,.9)),18,1.6,(.75,.88,1)),(V((.4,1.4,-1.4)),45,1.2,(.8,.9,1))):
        L=bpy.data.lights.new('l','AREA'); L.energy=en*S*S*((.85 if off.z>0 else .15) if name[:3]=='ch_' else 1); L.size=sz*S; L.color=col; lo_=bpy.data.objects.new('l',L); sc.collection.objects.link(lo_)
        lo_.location=ctr+mw@(off*S); lo_.rotation_euler=(lo_.location-ctr).to_track_quat('Z','Y').to_euler()
    w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.75,.85,1,1); w.node_tree.nodes['Background'].inputs[1].default_value=.55
    r=sc.render; r.engine='CYCLES'; r.resolution_x=r.resolution_y=SIZE; r.film_transparent=True; r.filepath=f'{OUT}/{name}.png'; r.image_settings.file_format='PNG'; r.image_settings.color_mode='RGBA'
    sc.cycles.samples=48; sc.cycles.use_denoising=True; sc.cycles.transparent_max_bounces=24; sc.cycles.max_bounces=6; sc.view_settings.view_transform='Standard'
    bpy.ops.render.render(write_still=True)
import time
for n in (ONLY or list(CH)): 
    t=time.time(); render(n); print('DONE',n,round(time.time()-t,1),flush=True)
