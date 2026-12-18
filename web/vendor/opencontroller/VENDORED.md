# OpenController drawings

`pads.json` here is made from [OpenController](https://github.com/Brunovncs/OpenController)
(MIT, see `LICENSE`) by `web/tools/pads.py`:

- Repo: https://github.com/Brunovncs/OpenController
- Commit `e04b9b7a97c7b4737a6025e021cb71fb2c79cd78` (2026-12-15)
- From: `assets/pads.json` (the drawings) and `crates/open-controller-core/src/models.rs` (which USB ids get each)

Kept: the gamepads and handhelds (62 drawings). Left out: wheels, flight sticks, the arcade
stick, pads without a stick, the rear views, and the Stadia and original Xbox drawings (CC BY-SA).
The DualShock 3 and 4 drawings are traced from Tokyoship's drawings on Wikimedia Commons
(CC BY 3.0): the credit is in `pads.json` ("credits"), which ships with the page.

`web/tools/pads-own.json` adds this project's own: the Retroid Pocket G2 and 5 (one drawing, two names), the
DualShock 4's d-pad, and the DualShock 3's outline, shoulders, d-pad and buttons.

To update: check out the new commit, run `python web/tools/pads.py <checkout>`, change the
commit above, then `python tools/deps.py backup`.
