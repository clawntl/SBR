"""Compare two KiCad netlists by pin: python -I -X utf8 compare_netlists.py before.net after.net

Shows parts whose value or footprint changed, and pin groups that were lost, added or renamed.
Use it to prove that a schematic redraw changed no connections.
"""
import re,sys
def load(p):
    s=open(p,encoding='utf8').read(); t=re.findall(r'"(?:[^"\\]|\\.)*"|[()]|[^\s()]+',s); st=[[]]
    for x in t:
        if x=='(': st.append([])
        elif x==')': y=st.pop(); st[-1].append(y)
        else: st[-1].append(x.strip('"'))
    r=st[0][0]; g=lambda n,k:[x for x in n if isinstance(x,list) and x and x[0]==k]; v=lambda n,k:g(n,k)[0][1] if g(n,k) and len(g(n,k)[0])>1 else ''
    C={v(c,'ref'):(v(c,'value'),v(c,'footprint')) for c in g(g(r,'components')[0],'comp')}
    N={frozenset(v(x,'ref')+'.'+v(x,'pin') for x in g(n,'node')):v(n,'name') for n in g(g(r,'nets')[0],'net')}
    return C,N
(a,A),(b,B)=load(sys.argv[1]),load(sys.argv[2])
print('parts',len(a),len(b),'part diffs',{k:(a.get(k),b.get(k)) for k in a.keys()|b.keys() if a.get(k)!=b.get(k)}); print('nets',len(A),len(B),'identical groups:',A.keys()==B.keys())
for k in list(A.keys()-B.keys())[:25]: print(' lost',A[k],sorted(k)[:12])
for k in list(B.keys()-A.keys())[:25]: print(' new ',B[k],sorted(k)[:12])
print('renamed',[(A[k],B[k]) for k in A.keys()&B.keys() if A[k]!=B[k]])
