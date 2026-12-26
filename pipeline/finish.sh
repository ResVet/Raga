#!/bin/bash
# Corrections and refinements after build_models.sh and export_meta.py, in the order in which they build on one another.
#
#   pipeline/finish.sh
#
# Every step can be repeated: a file that has been through it is left alone or comes out the same. The steps read the
# models with glTF Transform, which the app itself does not use:
#   npm i --no-save @gltf-transform/core @gltf-transform/extensions meshoptimizer
# If models changed, the movements of what is carried along have to be worked out again: rig/geometry.mjs, rig/follow.mjs.
set -euo pipefail
cd "$(dirname "$0")"
node fix_attachments.mjs                    # origins and insertions: names, sides, roles
python3 fix_landmarks.py                    # landmarks: corrections by hand
node refine.mjs                             # rounder bones, closed seams, ligaments, tendons, vessels
node paint_attachments.mjs high ultra lite  # areas that the source does not have
node snap_foramina.mjs                      # landmarks of openings go to the middle of the opening
python3 fix_names.py                        # Latin and English names, pairs that lie on the wrong side
node skin_seams.mjs                         # no hairlines between the regions of the skin
node open_ends.mjs                          # which structures have to be drawn from both sides
node eyes.mjs                               # the eyeballs
