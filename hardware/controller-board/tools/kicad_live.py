"""Reload open KiCad editors after files changed on disk (KiCad 10, Windows).

  python kicad_live.py status    list editor windows and whether they have unsaved changes
  python kicad_live.py reload    File > Revert in every editor of this project

reload refuses to run if any editor has unsaved changes, because Revert would discard them.
"""
import ctypes, sys, time
from ctypes import wintypes as w
u = ctypes.WinDLL('user32', use_last_error=True)
u.GetMenu.restype = u.GetSubMenu.restype = w.HMENU
u.GetMenu.argtypes = [w.HWND]; u.GetSubMenu.argtypes = [w.HMENU, ctypes.c_int]
u.GetMenuItemCount.argtypes = [w.HMENU]; u.GetMenuItemID.argtypes = [w.HMENU, ctypes.c_int]
u.GetMenuStringW.argtypes = [w.HMENU, w.UINT, w.LPWSTR, ctypes.c_int, w.UINT]
u.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
CB = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
WM_COMMAND, BM_CLICK = 0x111, 0xF5
PROJECT = 'Controller Board S31'

def text(h):
    b = ctypes.create_unicode_buffer(512); u.GetWindowTextW(h, b, 512); return b.value
def cls(h):
    b = ctypes.create_unicode_buffer(128); u.GetClassNameW(h, b, 128); return b.value
def pid(h):
    p = w.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(p)); return p.value
def windows(parent=None):
    out = []; cb = CB(lambda h, _: out.append(h) or True)
    u.EnumChildWindows(parent, cb, 0) if parent else u.EnumWindows(cb, 0)
    return [h for h in out if u.IsWindowVisible(h)]
def editors():
    return [h for h in windows() if 'Schematic Editor' in text(h) or 'PCB Editor' in text(h)]
def items(m, path=''):
    for i in range(max(0, u.GetMenuItemCount(m))):
        b = ctypes.create_unicode_buffer(256); u.GetMenuStringW(m, i, b, 256, 0x400)
        name = b.value.split('\t')[0].replace('&', ''); s = u.GetSubMenu(m, i)
        if s: yield from items(s, path + name + ' > ')
        else: yield path + name, u.GetMenuItemID(m, i)

def dirty(h): return text(h).lstrip().startswith('*')
def mine(): 
    main = {pid(h) for h in windows() if text(h).lstrip('*').startswith(PROJECT) and 'KiCad' in text(h)}
    return [h for h in editors() if pid(h) in main or PROJECT in text(h)]
def dialogs(p, known): return [h for h in windows() if pid(h) == p and h not in known]

def reload():
    eds = mine()
    if not eds: print('no editor open: nothing to reload'); return 0
    bad = [text(h) for h in eds if dirty(h)]
    if bad: print('REFUSED, unsaved changes in:', *bad, sep='\n  '); return 2
    for h in eds:
        known = set(windows()); rid = next((i for n, i in items(u.GetMenu(h)) if n == 'File > Revert'), None)
        if rid is None: print('no Revert item in', text(h)); return 3
        u.PostMessageW(h, WM_COMMAND, rid, 0)
        for _ in range(40):                       # confirmation: only the expected one, only "Yes"/"Revert"
            time.sleep(.1); ds = dialogs(pid(h), known)
            if not ds: continue
            kids = windows(ds[0]); words = ' '.join([text(ds[0])] + [text(k) for k in kids])
            yes = [k for k in kids if cls(k) == 'Button' and text(k).replace('&', '') in ('Yes', 'Revert', 'OK')]
            if yes and 'evert' in words: u.PostMessageW(yes[0], BM_CLICK, 0, 0); print('confirmed:', words[:120]); break
            print('unexpected dialog, left open:', words[:300], [(cls(k), text(k)) for k in kids]); return 4
        else: print('no confirmation asked')
        for _ in range(100):
            time.sleep(.1)
            if u.IsWindowEnabled(h) and not dialogs(pid(h), known): break
        print('reloaded:', text(h))
    return 0

if __name__ == '__main__':
    if sys.argv[1:] == ['reload']: sys.exit(reload())
    for h in mine(): print('UNSAVED' if dirty(h) else 'clean  ', text(h))
