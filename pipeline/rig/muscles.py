"""Which muscles move, where they are fixed, and in which order they are solved (deep to superficial).

An end is a list of:
  @name        painted attachment area of the model (public/models/attachments), `*` takes all numbered parts
  scapula      a bone segment of skeleton.json (the side is added), touched within ~N mm (2.2 by default)
  bone=id      one bone of a segment
  mid          the edge along the midline of the back, carried by the vertebra at the same height
  belly        the edge along the midline of the abdomen, carried by sternum and pelvis
  cart         the costal cartilages
  low=a+b^f    the lowest share f of the muscle, carried by the nearest of the named segments
  tendon=seg   every tendinous part
  midline=a+b  the edge in the midline, carried by a (or shared between a and b along the way from a to b)
  loop=seg:x:y:z:r  whatever lies within r of a point (mm), tied to a segment by a sling of fascia
  #cluster^f   another muscle, only the first share f of the length (`z`: measured from the back)
`sling`: a place on the way where the muscle is tied to a bone (written like an end).
`ride`: not solved, simply carried by the bones it lies on.
`kink`: folds shorter than about twice this (mm) are drawn straight, the muscle does not keep length for them.
`loose`: near the upper and the lower joint the fascia of the limb lets go of a muscle that lifts off the bones when the joint
bends; its hold grows over about twice this length (mm).
`skip`: muscles solved before this one that it need not keep clear of. With a `+` only clear.c lays it over them.
`over`: takes part whenever one of these moves underneath it, even if its own ends stay where they are.
`groove`: the bone whose groove holds the tendon at the wrist; the others go over to the radius on their way down.
`fine`: how much closer the points for the app lie in tendons than in flesh.
`half`: an unpaired muscle of which only the right half is solved; the left half is its mirror image.
`!joint:radius` leaves out everything within so many millimetres of a joint centre.
"""
C = []
TOUCH = 1  # keeps clear of the muscles underneath while it is worked out; the thin ones of forearm, hand, leg and foot do without
LIMB = 0  # 1 arm, 2 leg: bellies are held beside the long bones of their own limb by its fascia


def c(name, members, o, i, sheet=0, tension=0.035, tendon=30.0, smooth=0.35, hs=1.25, h=(3.6, 13.0), vox=1.1, pull="", hull=0, nohit=0, gap=1.8, half=0, fascia=0.25, ride=0, limb=None, sling="", touch=None, fine=1.0, loose=(0, 0), kink=22, skip="", over="", groove=""):
    C.append(dict(name=name, m=members.split(), o=o.split(), i=i.split(), sheet=sheet, tension=tension, tendon=tendon, smooth=smooth,
                  hs=hs, h=h, vox=vox, pull=pull.split(), hull=hull, nohit=nohit, gap=gap, half=half, fascia=fascia, ride=ride, limb=LIMB if limb is None else limb, sling=sling.split(), touch=TOUCH if touch is None else touch, fine=fine, loose=loose, kink=kink, skip=skip.split(), over=over.split(), groove=groove))


def own(name, extra="", **k):
    """Muscle with one painted area at each end."""
    c(name, name, f"@{name}-o*", f"@{name}-e*", **k)

RIBS = lambda a, b: " ".join(f"rib{n}" for n in range(a, b + 1))

# ------------------------------------------------------------------ trunk
c("quadratus-lumborum-muscle", "quadratus-lumborum-muscle", "pelvis~4", "rib12 l1~3 l2~3 l3~3 l4~3")
c("diaphragm", "diaphragm", RIBS(7, 12) + " cart sternum~3 l1 l2 l3 t12", "tendon=dome", sheet=1, hs=2.2, h=(12, 18), half=1, vox=1.3)
c("abdominal-wall", "transversus-abdominis-muscle internal-abdominal-oblique-muscle external-abdominal-oblique-muscle rectus-abdominis-muscle pyramidalis-muscle linea-alba",
  RIBS(5, 12) + " cart sternum~3 l1~7 l2~7 l3~7 l4~7", "pelvis belly", sheet=1, hs=1.5, h=(11, 18), half=1, vox=1.6, gap=1.7)

# ------------------------------------------------------------------ back
# muscles that hug the spine and ribs are carried by them; the others slide over their shape
c("erector-spinae", "iliocostalis-lumborum-muscle iliocostalis-thoracis-muscle iliocostalis-colli-muscle longissimus-thoracis-muscle longissimus-colli-muscle longissimus-capitis-muscle spinalis-thoracis-muscle spinalis-colli-muscle spinalis-capitis-muscle",
  "", "", ride=1, h=(6, 13), vox=1.4, gap=1.7)
c("serratus-posterior", "serratus-posterior-superior-muscle serratus-posterior-inferior-muscle", "", "", ride=1, sheet=1, hs=2.2, h=(7, 13), vox=1.3)
NK = dict(vox=0.8, h=(3.4, 10))
c("scalene-muscles", "scalenus-anterior-muscle scalenus-medius-muscle scalenus-posterior-muscle", "c2 c3 c4 c5 c6 c7", "rib1 rib2", **NK)
c("splenius", "splenius-capitis-muscle splenius-colli-muscle", "mid", "skull c1 c2 c3", sheet=1, hs=1.6, **NK)

# ------------------------------------------------------------------ shoulder and arm
LIMB = 1
for n in ("subscapularis-muscle", "supraspinatus-muscle", "infraspinatus-muscle", "teres-minor-muscle"):
    own(n, hs=1.0)
c("coracobrachialis-muscle", "coracobrachialis-muscle", "@coracobrachialis-muscle-o", "humerus!gh:75")
c("triceps-brachii", "medial-head-of-triceps-brachii lateral-head-of-triceps-brachii long-head-of-triceps-brachii",
  "@long-head-of-triceps-brachii-o @lateral-head-of-triceps-brachii-o @medial-head-of-triceps-brachii-o", "@triceps-brachii-muscle-e", h=(4, 12))
own("brachialis-muscle")
c("biceps-brachii", "long-head-of-biceps-brachii short-head-of-biceps-brachii", "@long-head-of-biceps-brachii-o @short-head-of-biceps-brachii-o", "@biceps-brachii-muscle-e", pull="humerus")
c("teres-major-muscle", "teres-major-muscle", "@teres-major-muscle-o", "humerus~3.5", smooth=0.1, limb=0)
c("serratus-anterior-muscle", "serratus-anterior-muscle", "@serratus-anterior-muscle-e*", "@serratus-anterior-muscle-o", sheet=1, hs=2.0, h=(5, 12), hull=1, limb=0)
own("pectoralis-minor-muscle", limb=0, hull=1, sheet=1, hs=1.6)
c("subclavius-muscle", "subclavius-muscle", "rib1~3.5", "@subclavius-muscle-o", limb=0)
own("levator-scapulae", limb=0)
c("rhomboids", "rhomboid-major-muscle rhomboid-minor-muscle", "mid", "@rhomboid-major-muscle-e @rhomboid-minor-muscle-e", sheet=1, hs=2.0, h=(5, 11), hull=1, limb=0)
c("pectoralis-major", "clavicular-head-of-pectoralis-major-muscle sternocostal-head-of-pectoralis-major-muscle abdominal-part-of-pectoralis-major-muscle",
  "@pectoralis-major-muscle-o @sternocostal-head-of-pectoralis-major-muscle-e* @abdominal-part-of-pectoralis-major-muscle-o", "@pectoralis-major-muscle-e", sheet=1, hs=1.35, h=(5, 13), hull=1, limb=0)
c("latissimus-dorsi-muscle", "latissimus-dorsi-muscle", "@latissimus-dorsi-muscle-o mid pelvis", "humerus~4", sheet=1, tension=0.07, smooth=0.1, hs=1.9, h=(5.5, 13), hull=1, vox=1.4, limb=0)
c("deltoid", "acromial-part-of-deltoid-muscle clavicular-part-of-deltoid-muscle scapular-spinal-part-of-deltoid-muscle",
  "@acromial-part-of-deltoid-muscle-o @clavicular-part-of-deltoid-muscle-o @scapular-spinal-part-of-deltoid-muscle-o", "@deltoid-muscle-e", h=(4, 11), hs=1.0, limb=0)
c("trapezius", "ascending-part-of-trapezius-muscle descending-part-of-trapezius-muscle transverse-part-of-trapezius-muscle",
  "mid skull", "@ascending-part-of-trapezius-muscle-o @descending-part-of-trapezius-muscle-o @transverse-part-of-trapezius-muscle-o", sheet=1, hs=2.0, h=(5.5, 13), hull=1, vox=1.4, limb=0)

# ------------------------------------------------------------------ forearm
TOUCH = 0
W = "radius ulna carp1 carp2 mc4 mc5"
FI = " ".join(f"{p}{n}" for n in range(2, 6) for p in ("pp", "mp", "dp"))
HANDV = dict(vox=0.65, h=(3.0, 9.0), fine=1.6)
c("pronator-quadratus", "pronator-quadratus", "@pronator-quadratus-o", "@pronator-quadratus-e", sheet=1, hs=1.4, vox=0.8, h=(3, 8))
own("supinator", vox=0.8, h=(3, 8), sheet=1)
own("flexor-pollicis-longus", pull=W + " mc1 pp1 dp1", **HANDV)
c("flexor-digitorum-profundus", "flexor-digitorum-profundus", "ulna!el:18", "@flexor-digitorum-profundus-e*", pull=W + " " + FI, **HANDV)
c("flexor-digitorum-superficialis", "humero-ulnar-head-of-flexor-digitorum-superficialis radial-head-of-flexor-digitorum-superficialis",
  "@common-flexor-tendon-o @flexor-digitorum-superficialis-o", "@flexor-digitorum-superficialis-e*", pull=W + " " + FI, **HANDV)
c("lumbrical-muscles-of-hand", "lumbrical-muscles-of-hand", "#flexor-digitorum-profundus^0.4", "pp2 pp3 pp4 pp5", vox=0.5, h=(2.6, 6))
c("flexor-carpi-ulnaris", "humeral-head-of-flexor-carpi-ulnaris ulnar-head-of-flexor-carpi-ulnaris", "@common-flexor-tendon-o @ulnar-head-of-flexor-carpi-ulnaris-o", "@flexor-carpi-ulnaris-e", pull=W, vox=0.8, h=(3.5, 10))
c("flexor-carpi-radialis", "flexor-carpi-radialis", "@common-flexor-tendon-o", "carp2", pull=W, vox=0.8, h=(3.5, 10))
c("palmaris-longus-muscle", "palmaris-longus-muscle", "@common-flexor-tendon-o", "carp2~15 mc4~15 mc5~15", pull=W, vox=0.8, h=(3.5, 10))
c("pronator-teres", "superficial-head-of-pronator-teres deep-head-of-pronator-teres", "@pronator-teres-o ulna", "@pronator-teres-e", vox=0.8, h=(3.5, 10))
own("anconeus-muscle", vox=0.8, h=(3.5, 10))
own("extensor-indicis", pull=W + " pp2 mp2 dp2", **HANDV)
own("extensor-pollicis-longus", pull=W + " mc1 pp1 dp1", **HANDV)
own("extensor-pollicis-brevis", pull=W + " mc1 pp1", **HANDV)
own("abductor-pollicis-longus", pull=W + " mc1", **HANDV)
for n in ("extensor-carpi-radialis-brevis", "extensor-carpi-radialis-longus"):
    c(n, n, "@common-extensor-tendon-o~5" if n.endswith("brevis") else f"@{n}-o", f"@{n}-e", pull=W, vox=0.8, h=(3.5, 10))
c("extensor-carpi-ulnaris", "ulnar-head-of-extensor-carpi-ulnaris humeral-head-of-extensor-carpi-ulnaris", "@common-extensor-tendon-o~7 @extensor-carpi-ulnaris-o ulna~3!wr1:120", "mc5~4", pull=W, vox=0.8, h=(3.5, 10), groove="ulna")
c("extensor-digiti-minimi", "extensor-digiti-minimi", "@common-extensor-tendon-o~9", "pp5 mp5 dp5", pull=W + " pp5 mp5 dp5", **HANDV)
c("extensor-digitorum", "extensor-digitorum", "@common-extensor-tendon-o~7", "@extensor-digitorum-e*", pull=W + " " + FI, **HANDV)
own("brachioradialis-muscle", tension=0.1, fascia=0.08, smooth=0.6, vox=0.8, h=(3.5, 11))

# ------------------------------------------------------------------ hand
SM = dict(vox=0.5, h=(2.6, 7))
c("dorsal-interossei-muscles-of-hand", "dorsal-interossei-muscles-of-hand", "@dorsal-interossei-muscles-of-hand-o*", "pp2 pp3 pp4", **SM)
c("palmar-interossei-muscles", "palmar-interossei-muscles", "carp2 mc4 mc5", "pp2 pp4 pp5", **SM)
c("adductor-pollicis", "oblique-head-of-adductor-pollicis transverse-head-of-adductor-pollicis", "carp2", "@adductor-pollicis-e*", **SM)
c("opponens-pollicis-muscle", "opponens-pollicis-muscle", "carp2 carp1", "mc1", **SM)
c("flexor-pollicis-brevis", "superficial-head-of-flexor-pollicis-brevis deep-head-of-flexor-pollicis-brevis", "carp2 carp1", "pp1~4.5", **SM)
c("abductor-pollicis-brevis", "abductor-pollicis-brevis", "carp1 carp2", "pp1~6.5", **SM)
c("opponens-digiti-minimi-muscle-of-hand", "opponens-digiti-minimi-muscle-of-hand", "@opponens-digiti-minimi-muscle-of-hand-o", "mc5", **SM)
own("flexor-digiti-minimi-of-hand", **SM)
own("abductor-digiti-minimi-of-hand", **SM)

# ------------------------------------------------------------------ hip and thigh
TOUCH = 1
LIMB = 2
POP = dict(loose=(0, 120), kink=60)  # the hamstrings and the gracilis stand out like bowstrings behind the bent knee
c("obturator-externus", "obturator-externus", "@obturator-externus-o", "@trochanteric-insertion-e femur~3", hs=1.0)
c("obturator-internus", "obturator-internus", "@obturator-internus-o", "@trochanteric-insertion-e femur~3", hs=1.2)
c("gemelli", "superior-gemellus-muscle inferior-gemellus-muscle", "@superior-gemellus-muscle-o @inferior-gemellus-muscle-o", "@trochanteric-insertion-e femur~3")
own("quadratus-femoris-muscle")
own("piriformis-muscle")
c("gluteus-minimus-muscle", "gluteus-minimus-muscle", "@gluteus-minimus-muscle-o", "femur~3", hs=1.0)
own("gluteus-medius-muscle", hs=0.9)
c("iliopsoas", "iliacus-muscle psoas-major", "@iliacus-muscle-o t12 l1 l2 l3 l4 l5", "@iliopsoas-muscle-e")
own("pectineus-muscle")
c("adductor-brevis", "adductor-brevis", "pelvis", "femur!hip:70~3")
c("adductor-minimus", "adductor-minimus", "pelvis", "femur!hip:55~3")
c("adductor-magnus", "adductor-magnus", "@adductor-magnus-o", "@adductor-magnus-e", h=(4, 13))
own("adductor-longus")
own("gracilis-muscle", **POP)
c("quadriceps-femoris", "vastus-intermedius-muscle vastus-medialis-muscle vastus-lateralis-muscle rectus-femoris-muscle",
  "@rectus-femoris-muscle-o @vastus-lateralis-muscle-o @vastus-medialis-muscle-o @vastus-intermedius-muscle-o", "@quadriceps-femoris-muscle-e patella", h=(4.5, 13))
own("semimembranosus-muscle", **POP)
c("biceps-femoris", "long-head-of-biceps-femoris short-head-of-biceps-femoris", "@long-head-of-biceps-femoris-o @short-head-of-biceps-femoris-e", "@biceps-femoris-muscle-e", **POP)
own("semitendinosus-muscle", **POP)
own("sartorius-muscle", fascia=0.03, loose=(100, 100), kink=60)
c("gluteus-maximus", "gluteus-maximus-muscle tensor-fasciae-latae iliotibial-tract", "@gluteus-maximus-muscle-o @tensor-fasciae-latae-o", "@gluteus-maximus-muscle-e tibia~3", h=(5, 14), vox=1.4)

# ------------------------------------------------------------------ leg
TOUCH = 0
A = "tibia talus foot"
TO = " ".join(f"{p}{n}" for n in range(2, 6) for p in ("tp", "tm", "td"))
own("popliteus-muscle", vox=0.9)
c("tibialis-posterior-muscle", "tibialis-posterior-muscle", "@tibialis-posterior-muscle-o", "foot", pull=A, vox=0.9)
own("flexor-digitorum-longus", pull=A + " " + TO, vox=0.8, h=(3.2, 10), fine=1.4)
own("flexor-hallucis-longus", pull=A + " tp1 td1", vox=0.8, h=(3.2, 10), fine=1.4)
c("quadratus-plantae-muscle", "quadratus-plantae-muscle", "foot", "#flexor-digitorum-longus", vox=0.7, h=(3, 8))
c("lumbrical-muscles-of-foot", "lumbrical-muscles-of-foot", "#flexor-digitorum-longus^0.4z", "tp2 tp3 tp4 tp5", vox=0.5, h=(2.6, 6))
c("triceps-surae", "soleus-muscle lateral-head-of-gastrocnemius medial-head-of-gastrocnemius plantaris-muscle calcaneal-tendon",
  "@soleus-muscle-o* @lateral-head-of-gastrocnemius-o @medial-head-of-gastrocnemius-o @plantaris-muscle-o", "@triceps-surae-muscle-e", h=(4, 12))
own("tibialis-anterior-muscle", pull=A, vox=0.9)
c("extensor-hallucis-longus", "extensor-hallucis-longus", "@extensor-hallucis-longus-o", "tp1~3", pull=A + " tp1 td1", vox=0.8, h=(3.2, 10), fine=1.4)
c("extensor-digitorum-longus", "extensor-digitorum-longus tendon-of-extensor-digitorum-longus", "@extensor-digitorum-longus-o*", "@extensor-digitorum-longus-e*", pull=A + " " + TO, vox=0.8, h=(3.2, 10), fine=1.4)
own("fibularis-tertius-muscle", pull=A, vox=0.8, h=(3.2, 10))
own("fibularis-brevis-muscle", pull=A, vox=0.8, h=(3.2, 10))
c("fibularis-longus-muscle", "fibularis-longus-muscle", "@fibularis-longus-muscle-o", "bone=medial-cuneiform-bone-r bone=first-metatarsal-bone-r", pull=A, vox=0.8, h=(3.2, 10))

# ------------------------------------------------------------------ foot
c("dorsal-interossei-muscles-of-foot", "dorsal-interossei-muscles-of-foot", "foot", "tp2 tp3 tp4", **SM)
c("plantar-interossei-muscles", "plantar-interossei-muscles", "foot", "tp3 tp4 tp5", **SM)
c("flexor-hallucis-brevis", "medial-head-of-flexor-hallucis-brevis lateral-head-of-flexor-hallucis-brevis", "@lateral-head-of-flexor-hallucis-brevis-o* foot", "tp1", **SM)
c("adductor-hallucis", "oblique-head-of-adductor-hallucis transverse-head-of-adductor-hallucis", "@oblique-head-of-adductor-hallucis-o* @transverse-head-of-adductor-hallucis-e*", "bone=sesamoid-bones-of-foot-r", **SM)
c("flexor-digiti-minimi-of-foot", "flexor-digiti-minimi-of-foot", "foot", "tp5", **SM)
c("abductor-hallucis", "abductor-hallucis", "@abductor-hallucis-o", "tp1", vox=0.7, h=(3, 9))
c("abductor-digiti-minimi-of-foot", "abductor-digiti-minimi-of-foot", "foot", "tp5", vox=0.7, h=(3, 9))
c("flexor-digitorum-brevis", "flexor-digitorum-brevis", "@flexor-digitorum-brevis-o", "tm2 tm3 tm4 tm5", vox=0.7, h=(3, 8), pull="foot " + TO)
c("extensor-digitorum-brevis", "extensor-digitorum-brevis", "foot", "@extensor-digitorum-brevis-e*", vox=0.6, h=(3, 8), pull="foot " + TO)
c("extensor-hallucis-brevis", "extensor-hallucis-brevis", "@extensor-hallucis-brevis-o", "@extensor-hallucis-brevis-e tp1", vox=0.6, h=(3, 8), pull="foot tp1")

# ------------------------------------------------------------------ larynx
TOUCH = 0
LIMB = 0
LA = dict(vox=0.35, h=(1.8, 5), smooth=0.3)
c("cricothyroid", "straight-part-of-cricothyroid-muscle oblique-part-of-cricothyroid-muscle", "cricoid~1.6", "thyroid~1.6", **LA)
c("thyro-arytenoid", "external-part-of-thyro-arytenoid-muscle thyro-epiglottic-part-of-thyro-arytenoid-muscle", "thyroid~1.6", "arytenoid~1.6", **LA)
c("lateral-crico-arytenoid-muscle", "lateral-crico-arytenoid-muscle", "cricoid~1.6", "arytenoid~3.5", **LA)
c("posterior-crico-arytenoid-muscle", "posterior-crico-arytenoid-muscle", "cricoid~6.2", "arytenoid~6.2", **LA)
c("transverse-arytenoid-muscle", "transverse-arytenoid-muscle", "midline=cricoid", "arytenoid~1.6", half=1, **LA)

# ------------------------------------------------------------------ jaw
c("lateral-pterygoid", "superior-head-of-lateral-pterygoid-muscle inferior-head-of-lateral-pterygoid-muscle", "skull~2.4", "mandible~3.5", vox=0.6, h=(2.6, 7))
c("medial-pterygoid-muscle", "medial-pterygoid-muscle", "@medial-pterygoid-muscle-o* skull~1.6", "@medial-pterygoid-muscle-e", vox=0.6, h=(2.6, 7))
c("temporalis-muscle", "temporalis-muscle", "@temporalis-muscle-o*", "@temporalis-muscle-e", vox=0.8, h=(4.5, 10), gap=2.1)
c("bucinator", "bucinator", "skull", "mandible", vox=0.6, h=(3, 8), sheet=1)
c("masseter", "deep-part-of-masseter superficial-part-of-masseter", "@masseter-o*", "@masseter-e", vox=0.7, h=(3, 8))

# ------------------------------------------------------------------ neck
TOUCH = 1
NK = dict(vox=0.8, h=(3.4, 10))
CHIN = "+mylohyoid-muscle +geniohyoid-muscle +stylohyoid-muscle +digastric"
c("mylohyoid-muscle", "mylohyoid-muscle", "@mylohyoid-muscle-o", "hyoid~2.5 midline=hyoid+mandible", vox=0.6, h=(3, 8), sheet=1)
c("geniohyoid-muscle", "geniohyoid-muscle", "mandible~3", "hyoid~2.5", vox=0.6, h=(3, 8))
c("stylohyoid-muscle", "stylohyoid-muscle", "skull", "hyoid~3", vox=0.6, h=(3, 7))
c("digastric", "posterior-belly-of-digastric-muscle intermediate-tendon-of-digastric-muscle anterior-belly-of-digastric-muscle", "skull", "@anterior-belly-of-digastric-muscle-e", sling="hyoid~5", vox=0.6, h=(3, 7))
c("thyrohyoid-muscle", "thyrohyoid-muscle", "thyroid", "hyoid", vox=0.6, h=(3, 7))
c("sternothyroid-muscle", "sternothyroid-muscle", "sternum~3 cart~3", "thyroid", vox=0.7, h=(3, 8))
c("sternohyoid-muscle", "sternohyoid-muscle", "@sternohyoid-muscle-o sternum clavicle", "@sternohyoid-muscle-e hyoid", vox=0.7, h=(3, 8), kink=40, tension=0.12,
  skip="+thyrohyoid-muscle +sternothyroid-muscle " + CHIN)  # the floor of the mouth comes down in front of it when the head bends
c("omohyoid-muscle", "omohyoid-muscle", "@omohyoid-muscle-o", "@omohyoid-muscle-e hyoid", sling="loop=rib1:-48:1435:4:10", vox=0.7, h=(3, 8), kink=60, tension=0.08,
  skip="+thyrohyoid-muscle +sternothyroid-muscle +sternohyoid-muscle +scalene-muscles " + CHIN)
c("sternocleidomastoid-muscle", "sternocleidomastoid-muscle", "@sternocleidomastoid-muscle-o*", "@sternocleidomastoid-muscle-e skull~3", kink=70, tension=0.1,
  skip="+scalene-muscles +splenius +levator-scapulae digastric stylohyoid-muscle thyrohyoid-muscle sternothyroid-muscle sternohyoid-muscle omohyoid-muscle", **NK)  # runs straight; when the head goes back the muscles of the hyoid come forward beside it
c("platysma", "platysma", "low=clavicle+sternum^0.12 #sternocleidomastoid-muscle #trapezius", "mandible~5", sheet=1, kink=50, hs=2.2, vox=0.9, h=(5, 9),
  over="digastric mylohyoid-muscle thyrohyoid-muscle sternohyoid-muscle omohyoid-muscle")
