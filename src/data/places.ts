// Entries that the model has no shape for under their own name, and what is lit up instead. A list that starts
// with "=" is the thing itself, put together from its parts; any other list is where the thing lies.
// Entries of which a text names the bone, the joint, the vessel or the nerve they belong to do without a line here.
const LINES = `
quadriceps-femoris-muscle: = rectus-femoris-muscle vastus-lateralis-muscle vastus-medialis-muscle vastus-intermedius-muscle
triceps-surae-muscle: = medial-head-of-gastrocnemius lateral-head-of-gastrocnemius soleus-muscle
papillary-muscles: = inferior-papillary-muscle-of-right-ventricle anterior-papillary-muscle-of-right-ventricle septal-papillary-muscle-of-right-ventricle inferior-papillary-muscle-of-left-ventricle
left-atrioventricular-valve: posterior-leaflet-of-left-atrioventricular-valve
ethmoidal-cells: = anterior-cells-of-ethmoid-bone middle-cells-of-ethmoid-bone posterior-cells-of-ethmoid-bone
frontal-sinus: = sinus-of-frontal-bone
sphenoidal-sinus: = sinus-of-sphenoid-bone
compages-thoracis: = thoracic-skeleton
skeleton-axiale: = cranium vertebral-column thoracic-skeleton
gomphosis: = teeth

articularis-genus-muscle: vastus-intermedius-muscle
psoas-minor: psoas-major
palmaris-brevis-muscle: palmar-aponeurosis
subcostal-muscles: innermost-intercostal-muscles
vocalis-muscle: external-part-of-thyro-arytenoid-muscle
tendon-sheaths-of-toes: tendon-sheath-of-flexor-digitorum-longus

anterior-leaflet-of-left-atrioventricular-valve: posterior-leaflet-of-left-atrioventricular-valve left-ventricle
anterior-leaflet-of-right-atrioventricular-valve: septal-leaflet-of-right-atrioventricular-valve inferior-leaflet-of-right-atrioventricular-valve right-ventricle
anterior-papillary-muscle-of-left-ventricle: left-ventricle
chordae-tendineae: inferior-papillary-muscle-of-right-ventricle anterior-papillary-muscle-of-right-ventricle septal-papillary-muscle-of-right-ventricle inferior-papillary-muscle-of-left-ventricle
trabeculae-carneae: left-ventricle right-ventricle
interventricular-septum: left-ventricle right-ventricle
septomarginal-trabecula: right-ventricle
conus-arteriosus: right-ventricle
pectinate-muscles: right-atrium left-atrium
auricle-of-left-atrium: left-atrium
auricle-of-right-atrium: right-atrium
smallest-cardiac-veins: right-atrium right-ventricle left-atrium left-ventricle
pericardium: heart
fibrous-pericardium: heart
serous-pericardium: heart
parietal-layer-of-serous-pericardium: heart
visceral-layer-of-serous-pericardium: heart
pericardial-cavity: heart
transverse-pericardial-sinus: ascending-aorta pulmonary-trunk
oblique-pericardial-sinus: left-atrium
ligamentum-arteriosum: aortic-arch left-pulmonary-artery

mediastinum: heart ascending-aorta aortic-arch thoracic-aorta superior-vena-cava trachea oesophagus
superior-mediastinum: aortic-arch brachiocephalic-trunk superior-vena-cava left-brachiocephalic-vein right-brachiocephalic-vein trachea left-lobe-of-thymus right-lobe-of-thymus
inferior-mediastinum: heart thoracic-aorta oesophagus
anterior-mediastinum: body-of-sternum
middle-mediastinum: heart
posterior-mediastinum: thoracic-aorta oesophagus azygos-vein hemi-azygos-vein accessory-hemi-azygos-vein
posterior-intercostal-veins: azygos-vein hemi-azygos-vein accessory-hemi-azygos-vein

parietal-pleura: pleura left-lung right-lung
visceral-pleura: pleura left-lung right-lung
costal-part-of-parietal-pleura: pleura left-lung right-lung
diaphragmatic-part-of-parietal-pleura: pleura diaphragm
mediastinal-part-of-parietal-pleura: pleura left-lung right-lung
cupula-of-pleura: pleura superior-lobe-of-left-lung superior-lobe-of-right-lung
pleural-cavity: pleura left-lung right-lung
pulmonary-cavity: pleura left-lung right-lung
costodiaphragmatic-recess: pleura diaphragm inferior-lobe-of-left-lung inferior-lobe-of-right-lung
costomediastinal-recess: pleura superior-lobe-of-left-lung superior-lobe-of-right-lung body-of-sternum
pulmonary-ligament: left-lung right-lung
bronchopulmonary-segment: left-lung right-lung
bronchioles: tracheobronchial-tree
membranous-wall-of-trachea: trachea
tracheal-cartilages: trachea
cricotracheal-ligament: cricoid-cartilage trachea

vocal-fold: thyroid-cartilage arytenoid-cartilage
vocal-ligament: thyroid-cartilage arytenoid-cartilage
rima-glottidis: thyroid-cartilage arytenoid-cartilage
conus-elasticus: cricoid-cartilage thyroid-cartilage arytenoid-cartilage
infraglottic-cavity: cricoid-cartilage
vestibular-fold: quadrangular-membrane
vestibular-ligament: quadrangular-membrane
laryngeal-ventricle: thyroid-cartilage quadrangular-membrane
laryngeal-vestibule: quadrangular-membrane epiglottis
laryngeal-inlet: epiglottis quadrangular-membrane
aryepiglottic-fold: quadrangular-membrane epiglottis
cuneiform-cartilage: quadrangular-membrane
thyroepiglottic-ligament: epiglottis thyroid-cartilage
hyoepiglottic-ligament: epiglottis hyoid-bone
triticeous-cartilage: lateral-thyrohyoid-ligament

nasal-cavity: mucosa-of-nasal-cavity
choana: mucosa-of-nasal-cavity
naris: major-alar-cartilage
nasal-conchae: inferior-nasal-concha-bone ethmoid-bone
maxillary-sinus: maxilla
sinus-maxillaris: maxilla
paranasal-sinuses: sinus-of-frontal-bone sinus-of-sphenoid-bone anterior-cells-of-ethmoid-bone middle-cells-of-ethmoid-bone posterior-cells-of-ethmoid-bone maxilla
sinus-paranasales: sinus-of-frontal-bone sinus-of-sphenoid-bone anterior-cells-of-ethmoid-bone middle-cells-of-ethmoid-bone posterior-cells-of-ethmoid-bone maxilla

costal-margin: costal-cartilage-of-seventh-rib costal-cartilage-of-eighth-rib costal-cartilage-of-ninth-rib costal-cartilage-of-tenth-rib
intercostal-space: external-intercostal-muscles
inferior-articular-process-of-vertebra: vertebra-l3

articulatio-synovialis: knee-joint
capsula-articularis: knee-joint
membrana-synovialis: knee-joint
cavitas-articularis: knee-joint
cartilago-articularis: knee-joint
ligamentum-articulare: knee-joint
junctura-cartilaginea: pubic-symphysis
junctura-fibrosa: tibiofibular-syndesmosis
sutura: parietal-bone frontal-bone occipital-bone

lateral-cord-of-brachial-plexus: branches-of-lateral-cord-of-brachial-plexus
medial-cord-of-brachial-plexus: medial-pectoral-nerve ulnar-nerve medial-antebrachial-cutaneous-nerve
lateral-root-of-median-nerve: median-nerve
medial-root-of-median-nerve: median-nerve
lumbosacral-trunk: sacral-plexus
superior-laryngeal-nerve: vagus-nerve-x
external-laryngeal-nerve: vagus-nerve-x
internal-laryngeal-nerve: vagus-nerve-x
recurrent-laryngeal-nerve: vagus-nerve-x
superior-thoracic-artery: axillary-artery
deep-median-vein: median-antebrachial-vein
`;

export interface Place {
  keys: string[];
  /** The parts make up the thing itself, rather than the place where it lies. */
  self: boolean;
}

export const PLACES = new Map<string, Place>(
  LINES.split('\n')
    .filter((l) => l.includes(':'))
    .map((l) => {
      const [key, list] = l.split(':');
      const keys = list.trim().split(/\s+/);
      return [key.trim(), { keys: keys.filter((k) => k !== '='), self: keys[0] === '=' }];
    }),
);

/** Whole classes of bones, picked out by their keys. */
export const CLASSES: Record<string, RegExp> = {
  vertebra: /^(atlas-c1|axis-c2|vertebra-[ctl]\d+)$/,
  'cervical-vertebra': /^(atlas-c1|axis-c2|vertebra-c\d)$/,
  'thoracic-vertebra': /^vertebra-t\d+$/,
  'lumbar-vertebra': /^vertebra-l\d$/,
  rib: /^[a-z]+-rib$/,
  'skeleton-appendiculare': /^(clavicle|scapula|humerus|radius|ulna|hip-bone|femur|patella|tibia|fibula|talus|calcaneus|(scaphoid|lunate|triquetrum|pisiform|trapezium|trapezoid|capitate|hamate|navicular|cuboid|[a-z]+-cuneiform|[a-z]+-metacarpal|[a-z]+-metatarsal)-bone|[a-z]+-phalanx-of-.*|sesamoid-bones-of-.*)$/,
};
