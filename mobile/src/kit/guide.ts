// What to download, and why: the needs every disaster brings (topics), the essentials everyone gets, the packs to add
// if there's room, and each download's own page: what it is, why it matters when the internet's down, what's inside
// and what it can answer.
import type { icons } from "@/components/icon";
import { book, bytesIn, catalog, MODEL, type Book } from "@/kit/catalog";
import type { Place } from "@/kit/places";
import type { Item } from "@/kit/store";

export type TopicId = "medical" | "water" | "food" | "shelter" | "power" | "repair" | "around" | "touch" | "learning";
export type Topic = { id: TopicId; label: string; when: string; icon: keyof typeof icons };

// What people go through, not kinds of disaster: a flood, a storm and a power cut bring the same needs
export const TOPICS: Topic[] = [
  { id: "medical", label: "Medical", when: "Someone's hurt or sick", icon: "firstAid" },
  { id: "water", label: "Water", when: "The water isn't safe", icon: "drop" },
  { id: "food", label: "Food", when: "Food runs low, or the fridge is off", icon: "food" },
  { id: "shelter", label: "Shelter and safety", when: "Home isn't safe, or you have to stay put", icon: "shelter" },
  { id: "power", label: "Power", when: "The power's out", icon: "power" },
  { id: "repair", label: "Repair", when: "Something breaks and no one can come", icon: "wrench" },
  { id: "around", label: "Getting around", when: "You have to leave, or find your way", icon: "map" },
  { id: "touch", label: "Staying in touch", when: "The phones are down", icon: "radio" },
  { id: "learning", label: "Learning", when: "Schools are shut, or you need to look something up", icon: "school" },
];

export type Info = {
  topics: TopicId[]; // the first is the one it helps with most
  about: string; // what it is
  why: string; // why it matters when the internet's down
  inside: string[];
  asks: string[]; // questions it can answer
  by: string; // who makes it
};

// The map isn't a book, nor is the AI a phone downloads (MODEL), but they're on the list with them, with pages like theirs
export const MAP = "map";

const STACK = "Stack Exchange's community";

export const INFO: Record<string, Info> = {
  [MAP]: {
    topics: ["around", "medical", "shelter"],
    about: "The map of where you live, with every street, path and building, and the rest of the world in less detail.",
    why: "When you have to leave, or find the nearest hospital, the phone shows the way without signal.",
    inside: [
      "Directions by car, bike or on foot",
      "Hospitals, pharmacies, shelters and fuel",
      "Address search",
      "Turns spoken as you go",
    ],
    asks: ["Where's the nearest hospital?", "How do I get to the shelter on foot?"],
    by: "OpenStreetMap's mappers, through Protomaps and Geofabrik",
  },
  [MODEL.id]: {
    topics: ["medical", "water", "shelter"],
    about: "Google's open AI, Gemma, in its build for phones. It writes Ask's answers from the books on this phone.",
    why: "With no internet and no one to ask, it reads your books for you and answers in steps.",
    inside: ["Answers in steps, from your books", "The page each step comes from", "Works on the phone alone"],
    asks: ["How do I treat a burn?", "How do I make water safe to drink?"],
    by: "Google, through Hugging Face",
  },
  mdwiki_en_all_maxi: {
    topics: ["medical"],
    about: "Wikipedia's articles on health and medicine, chosen and kept by WikiProjectMed, with pictures.",
    why: "Look up a condition, a medicine or an injury when no doctor or pharmacist can be reached.",
    inside: ["Conditions and their signs", "Medicines and what they're for", "Injuries and first aid", "Diagrams"],
    asks: ["What are the signs of a heart attack?", "What is amoxicillin for?"],
    by: "WikiProjectMed and Wikipedia's editors",
  },
  "zimgit-medicine_en": {
    topics: ["medical"],
    about:
      "Medical books written for places far from a doctor, among them Where There Is No Doctor and the US Army's " +
      "first aid manual.",
    why: "They were written for exactly this: treating people yourself when help can't come.",
    inside: [
      "First aid for the worst emergencies",
      "Wounds, burns and broken bones",
      "Dehydration and the drink that treats it",
    ],
    asks: ["How do I stop heavy bleeding?", "How do I make a rehydration drink?", "How do I splint a broken arm?"],
    by: "Their authors, gathered into a collection",
  },
  "irp.fas.org_en_military-medicine": {
    topics: ["medical"],
    about: "The US military's medical manuals, from the Federation of American Scientists' archive.",
    why: "Made for treating serious injuries far from a hospital, which a disaster can make of anywhere.",
    inside: ["First aid, the Army's field manual", "Bleeding and tourniquets", "Burns, fractures and shock"],
    asks: ["When should I use a tourniquet?", "How do I treat someone in shock?"],
    by: "The US military",
  },
  "zimgit-water_en": {
    topics: ["water"],
    about:
      "Guides to finding, filtering and disinfecting drinking water, such as Washington State's sheet for emergencies.",
    why: "Unsafe water makes people sick fast after a disaster, and a few simple steps make it safe.",
    inside: ["Boiling and bleach", "Filters you can make", "Storing water"],
    asks: ["How much bleach makes water safe?", "How long should I boil water?"],
    by: "Their authors, gathered into a collection",
  },
  "zimgit-food-preparation_en": {
    topics: ["food"],
    about: "Guides to storing, preserving and cooking food, written for people who keep supplies.",
    why: "When the power's out for days, keeping food safe and cooking without a stove keeps everyone fed.",
    inside: ["Canning, drying and smoking", "Storing food for a long time", "Cooking without power"],
    asks: ["How do I dry meat?", "How do I store rice for a long time?"],
    by: "Their authors, gathered into a collection",
  },
  "zimgit-post-disaster_en": {
    topics: ["shelter", "water", "medical"],
    about: "Guides for the days and weeks after a disaster: shelter, sanitation, safe water and first aid.",
    why: "It covers what comes after the first hours, when help is slow and you're on your own.",
    inside: ["Emergency shelter", "Toilets and sanitation", "Safe water", "First aid"],
    asks: ["How do I make an emergency toilet?", "How do I keep warm without power?"],
    by: "Their authors, gathered into a collection",
  },
  "zimgit-knots_en": {
    topics: ["shelter"],
    about: "Knots for rope, tarps and rescue, each shown step by step.",
    why: "Tying down a tarp, hauling gear or making a rescue line all start with the right knot.",
    inside: ["Knots for tarps and shelters", "Knots for lifting and rescue", "Pictures of each step"],
    asks: ["How do I tie a bowline?", "Which knot holds a tarp down?"],
    by: "Their authors, gathered into a collection",
  },
  "medlineplus.gov_en_all": {
    topics: ["medical"],
    about: "The US National Library of Medicine's guide to illnesses, medical tests, medicines and supplements.",
    why: "Clear, trustworthy answers about a medicine or a symptom when there's no one to ask.",
    inside: ["Health topics from A to Z", "Medicines and supplements", "Medical tests", "A medical encyclopedia"],
    asks: ["What are the side effects of prednisone?", "When is a fever in a baby an emergency?"],
    by: "The US National Library of Medicine",
  },
  "wwwnc.cdc.gov_en_all": {
    topics: ["medical", "water", "food"],
    about: "The CDC's guide for travelers: diseases, vaccines, and safe food and water.",
    why: "After a disaster, the illnesses travelers guard against can come home: dirty water, spoiled food, mosquitoes.",
    inside: ["Diseases by name", "Safe food and water", "Bites and stings", "Vaccines"],
    asks: ["How do I avoid cholera?", "What should I do after an animal bite?"],
    by: "The US Centers for Disease Control and Prevention",
  },
  "libretexts.org_en_med": {
    topics: ["medical", "learning"],
    about: "College textbooks on anatomy, nursing, pharmacology and more.",
    why: "Goes deeper than first aid, for when you need to understand what's happening in the body.",
    inside: ["Anatomy and physiology", "Nursing", "Pharmacology"],
    asks: ["How do antibiotics work?", "How do I take someone's blood pressure?"],
    by: "LibreTexts' authors",
  },
  "medicalsciences.stackexchange.com_en_all": {
    topics: ["medical"],
    about: "Questions and answers on how the body, illnesses and medicines work.",
    why: "Real questions people asked, answered by people who know: often the very one you have.",
    inside: ["Illnesses", "How medicines work", "The body"],
    asks: ["Why does a fever happen?", "Is expired medicine safe to take?"],
    by: STACK,
  },
  "ready.gov_en_all": {
    topics: ["shelter", "power", "touch"],
    about: "FEMA's guides to getting ready for every kind of emergency, and getting through it.",
    why: "Step by step plans for floods, fires, storms, earthquakes, power cuts and more.",
    inside: [
      "A guide for each kind of disaster",
      "A plan for your family",
      "What goes in an emergency kit",
      "Power cuts",
    ],
    asks: ["What do I do in an earthquake?", "Is food in the fridge safe after a power cut?"],
    by: "FEMA, the US Federal Emergency Management Agency",
  },
  "urban-prepper_en_all": {
    topics: ["shelter", "water", "food"],
    about: "Getting through an emergency in a city: water, food, gear, and staying put or leaving.",
    why: "Most advice assumes land and a garage. This is for apartments and city streets.",
    inside: ["Staying put or leaving", "Water and food in an apartment", "Gear for a city"],
    asks: ["Should I stay home or leave?", "How much water should I store?"],
    by: "Urban Prepper",
  },
  lrnselfreliance_en_all: {
    topics: ["food", "power"],
    about: "Videos on homesteading, beekeeping and getting ready for emergencies.",
    why: "Skills for living on less when stores stay shut: growing food, keeping bees, making do.",
    inside: ["Homesteading", "Beekeeping", "Getting ready"],
    asks: ["How do I start a beehive?", "How do I preserve eggs?"],
    by: "Learning Self-Reliance",
  },
  ifixit_en_all: {
    topics: ["repair", "power"],
    about: "Repair guides with photos, for phones, appliances, cars and tools.",
    why: "When nothing can be replaced, fixing what you have matters: a radio, a phone, a generator.",
    inside: ["Phones and electronics", "Appliances", "Cars and tools", "Photos of each step"],
    asks: ["How do I replace a phone battery?", "How do I fix a leaking faucet?"],
    by: "iFixit's community",
  },
  appropedia_en_all_maxi: {
    topics: ["power", "water", "shelter", "repair"],
    about: "A wiki of off-grid and low-tech ways to get power, water, shelter and more.",
    why: "Practical designs for making what you need from what's at hand.",
    inside: ["Solar and small power", "Water filters and pumps", "Stoves", "Building"],
    asks: ["How do I make a rocket stove?", "How do I build a solar water heater?"],
    by: "Appropedia's community",
  },
  "cd3wdproject.org_en_all": {
    topics: ["food", "water", "medical", "repair"],
    about: "Over 900 practical manuals on farming, water, health and building, from aid groups.",
    why: "Written for places without power or supplies, which a long outage makes of anywhere.",
    inside: ["Farming and food", "Water and sanitation", "Health", "Building"],
    asks: ["How do I dig a well?", "How do I make a hand pump?"],
    by: "The CD3WD project",
  },
  energypedia_en_all_nopic: {
    topics: ["power"],
    about: "A wiki on solar panels, batteries and small power systems.",
    why: "When the grid's down, a small solar setup can keep lights, radios and phones going.",
    inside: ["Solar panels and batteries", "Small power systems", "Energy for cooking"],
    asks: ["How big a battery do I need for a solar panel?", "How do I wire solar panels?"],
    by: "Energypedia's community",
  },
  armypubs_en_all: {
    topics: ["shelter", "medical", "around"],
    about: "The US Army's field manuals and other publications: survival, first aid, finding your way and more.",
    why: "Tested instructions for staying alive, treating injuries and finding your way in hard conditions.",
    inside: ["Survival", "First aid", "Maps and land navigation", "Field sanitation"],
    asks: ["How do I find north without a compass?", "How do I build a shelter in the woods?"],
    by: "The US Army",
  },
  wikipedia_en_all_maxi: {
    topics: ["learning"],
    about: "The free encyclopedia. The phone gets its best 50,000 articles as text, unless you pick another size.",
    why: "The reference for nearly any question, from how a pump works to what a plant is.",
    inside: ["Articles on nearly everything", "Science, history and places", "How things work"],
    asks: ["How does a water pump work?", "What is carbon monoxide?"],
    by: "Wikipedia's editors",
  },
  wiktionary_en_all_nopic: {
    topics: ["learning"],
    about: "A full dictionary and thesaurus.",
    why: "Understand a word in a manual, on a label or in a medicine's leaflet.",
    inside: ["Meanings", "Synonyms", "Words from other languages"],
    asks: ["What does contraindicated mean?", "What's another word for urgent?"],
    by: "Wiktionary's editors",
  },
  wikibooks_en_all_maxi: {
    topics: ["learning"],
    about: "Open textbooks and how-tos, from cooking to first aid to fixing things.",
    why: "Longer than an encyclopedia's articles, for learning a skill from start to finish.",
    inside: ["How-tos", "Textbooks", "Cookbook"],
    asks: ["How do I bake bread?", "How do I read a map?"],
    by: "Wikibooks' editors",
  },
  wikivoyage_en_all_maxi: {
    topics: ["around", "learning"],
    about: "A travel guide to places around the world.",
    why: "If you have to leave, it tells you about where you're going: getting around, staying safe, where to sleep.",
    inside: ["Cities and regions", "Getting around", "Staying safe"],
    asks: ["How do I get around Chicago without a car?", "What's the climate like in Atlanta?"],
    by: "Wikivoyage's editors",
  },
  wikiversity_en_all_maxi: {
    topics: ["learning"],
    about: "Free courses and study guides on hundreds of subjects.",
    why: "Keep learning, or keep the kids learning, while schools are shut.",
    inside: ["Courses", "Study guides", "Lessons"],
    asks: ["How do I teach fractions?", "What is a cell?"],
    by: "Wikiversity's editors",
  },
  "libretexts.org_en_bio": {
    topics: ["learning"],
    about: "College biology textbooks, from cells to ecosystems.",
    why: "For students whose school is shut, and for understanding plants, animals and illness.",
    inside: ["Cells and genetics", "Plants and animals", "Ecology"],
    asks: ["How do vaccines work?", "How do plants grow?"],
    by: "LibreTexts' authors",
  },
  "libretexts.org_en_chem": {
    topics: ["learning", "shelter"],
    about: "College chemistry textbooks, from the basics to organic chemistry.",
    why: "Understand what's safe to mix, store or burn, and why.",
    inside: ["General chemistry", "Organic chemistry", "Reactions"],
    asks: ["Why is mixing bleach and ammonia dangerous?", "How does a battery work?"],
    by: "LibreTexts' authors",
  },
  "libretexts.org_en_eng": {
    topics: ["learning", "repair"],
    about: "Engineering textbooks: circuits, materials and mechanics.",
    why: "For building and fixing things properly: circuits, structures, machines.",
    inside: ["Circuits", "Materials", "Mechanics"],
    asks: ["How do I size a wire for a load?", "How strong is a wooden beam?"],
    by: "LibreTexts' authors",
  },
  "libretexts.org_en_phys": {
    topics: ["learning"],
    about: "College physics textbooks.",
    why: "The basics behind electricity, heat and motion, for students and anyone who tinkers.",
    inside: ["Electricity", "Heat", "Motion"],
    asks: ["How does a generator make electricity?", "Why does insulation keep heat in?"],
    by: "LibreTexts' authors",
  },
  "libretexts.org_en_geo": {
    topics: ["learning", "shelter"],
    about: "Geology, weather and climate textbooks.",
    why: "Understand earthquakes, floods and the weather that brings them.",
    inside: ["Earthquakes and volcanoes", "Weather", "Climate"],
    asks: ["What causes a flash flood?", "How do hurricanes form?"],
    by: "LibreTexts' authors",
  },
  "libretexts.org_en_math": {
    topics: ["learning"],
    about: "Math textbooks, from arithmetic to calculus and statistics.",
    why: "Keep math going while schools are shut.",
    inside: ["Arithmetic and algebra", "Geometry", "Calculus and statistics"],
    asks: ["How do I find the area of a circle?", "How do percentages work?"],
    by: "LibreTexts' authors",
  },
  "diy.stackexchange.com_en_all": {
    topics: ["repair", "shelter", "power"],
    about: "Questions and answers on plumbing, wiring, heating and repairs around the house.",
    why: "Fix a leak, a breaker or a furnace yourself when no one can come.",
    inside: ["Plumbing", "Wiring", "Heating", "Repairs"],
    asks: ["How do I shut off the water to my house?", "Why does my breaker keep tripping?"],
    by: STACK,
  },
  "gardening.stackexchange.com_en_all": {
    topics: ["food"],
    about: "Growing food, plant problems and soil, answered by gardeners.",
    why: "Grow your own food when the shelves are empty.",
    inside: ["Vegetables", "Soil", "Pests and plant problems"],
    asks: ["When should I plant potatoes?", "Why are my tomato leaves yellow?"],
    by: STACK,
  },
  "cooking.stackexchange.com_en_all": {
    topics: ["food"],
    about: "Food safety, substitutions and techniques, answered by cooks.",
    why: "Make meals from what's left, and know what's still safe to eat.",
    inside: ["Food safety", "Substitutions", "Techniques"],
    asks: ["How long does cooked rice keep?", "What can I use instead of eggs?"],
    by: STACK,
  },
  "outdoors.stackexchange.com_en_all": {
    topics: ["around", "shelter"],
    about: "Camping, hiking, finding your way and staying safe outdoors.",
    why: "Shelter, fire, finding your way and staying safe outside, when you have to.",
    inside: ["Camping", "Navigation", "Wilderness safety"],
    asks: ["How do I start a fire in the rain?", "How do I stay warm sleeping outside?"],
    by: STACK,
  },
  "electronics.stackexchange.com_en_all": {
    topics: ["repair", "power"],
    about: "Circuits, batteries, solar and fixing electronics.",
    why: "Wire a battery to a light, or charge a phone from a car.",
    inside: ["Circuits", "Batteries and charging", "Repairs"],
    asks: ["Can I charge a phone from a car battery?", "How do I test a fuse?"],
    by: STACK,
  },
  "ham.stackexchange.com_en_all": {
    topics: ["touch"],
    about: "Ham radio licenses, antennas and emergency communication.",
    why: "When phones and the internet are down, radio still reaches people.",
    inside: ["Getting started", "Antennas", "Emergency communication"],
    asks: ["Which radio can I use without a license?", "How do I build a simple antenna?"],
    by: STACK,
  },
  "mechanics.stackexchange.com_en_all": {
    topics: ["repair", "around"],
    about: "Diagnosing and fixing cars, answered by mechanics.",
    why: "A car that runs can mean getting out, or getting someone to help.",
    inside: ["Engines", "Batteries and starting", "Tires and brakes"],
    asks: ["Why won't my car start?", "How do I jump-start a car?"],
    by: STACK,
  },
  "bicycles.stackexchange.com_en_all": {
    topics: ["repair", "around"],
    about: "Keeping a bike running, answered by riders and mechanics.",
    why: "When fuel runs out, a bike still goes.",
    inside: ["Flat tires", "Brakes and gears", "Chains"],
    asks: ["How do I fix a flat tire?", "Why does my chain keep slipping?"],
    by: STACK,
  },
  "sustainability.stackexchange.com_en_all": {
    topics: ["power", "water", "food"],
    about: "Saving energy and water, composting and living on less.",
    why: "Stretch what you have when supplies are short.",
    inside: ["Saving energy", "Saving water", "Composting"],
    asks: ["How do I collect rainwater?", "How do I compost at home?"],
    by: STACK,
  },
};

// Everyone gets these, in this order, with the map of where they live
export const ESSENTIALS = [
  "mdwiki_en_all_maxi",
  "zimgit-medicine_en",
  "irp.fas.org_en_military-medicine",
  "zimgit-water_en",
  "zimgit-food-preparation_en",
  "zimgit-post-disaster_en",
  "zimgit-knots_en",
];

export type Pack = { id: string; title: string; text: string; icon: keyof typeof icons; books: string[] };

// Then, if there's room: the most useful first
export const PACKS: Pack[] = [
  {
    id: "medicine",
    icon: "firstAid",
    title: "More medicine",
    text: "Guides to illnesses and medicines, the CDC's advice on safe food and water, and medical textbooks.",
    books: [
      "medlineplus.gov_en_all",
      "wwwnc.cdc.gov_en_all",
      "libretexts.org_en_med",
      "medicalsciences.stackexchange.com_en_all",
    ],
  },
  {
    id: "survival",
    icon: "shelter",
    title: "Emergency and survival guides",
    text: "FEMA's guides to every kind of disaster, the US Army's field manuals, and getting through it in a city or outdoors.",
    books: ["ready.gov_en_all", "urban-prepper_en_all", "armypubs_en_all", "outdoors.stackexchange.com_en_all"],
  },
  {
    id: "food",
    icon: "food",
    title: "Food and growing",
    text: "Growing, cooking and keeping food, and living on less.",
    books: [
      "gardening.stackexchange.com_en_all",
      "cooking.stackexchange.com_en_all",
      "lrnselfreliance_en_all",
      "sustainability.stackexchange.com_en_all",
    ],
  },
  {
    id: "repair",
    icon: "wrench",
    title: "Fixing things and power",
    text: "Repair guides for almost anything, solar and small power, and answers on houses, cars, bikes and radios.",
    books: [
      "ifixit_en_all",
      "appropedia_en_all_maxi",
      "cd3wdproject.org_en_all",
      "energypedia_en_all_nopic",
      "diy.stackexchange.com_en_all",
      "electronics.stackexchange.com_en_all",
      "mechanics.stackexchange.com_en_all",
      "bicycles.stackexchange.com_en_all",
      "ham.stackexchange.com_en_all",
    ],
  },
  {
    id: "wikipedia",
    icon: "globe",
    title: "Wikipedia and Wikivoyage",
    text: "The encyclopedia for nearly any question, and a travel guide for wherever you might have to go.",
    books: ["wikipedia_en_all_maxi", "wikivoyage_en_all_maxi"],
  },
  {
    id: "school",
    icon: "school",
    title: "School and learning",
    text: "Textbooks and courses, to keep learning while schools are shut.",
    books: [
      "wikibooks_en_all_maxi",
      "wikiversity_en_all_maxi",
      "libretexts.org_en_bio",
      "libretexts.org_en_chem",
      "libretexts.org_en_eng",
      "libretexts.org_en_phys",
      "libretexts.org_en_geo",
      "libretexts.org_en_math",
    ],
  },
];

// The books in this version of the app, so a list never names one the catalog left out
const known = (ids: string[]): Book[] => ids.map(book).filter((b): b is Book => !!b);

export const essentials = (): Book[] => known(ESSENTIALS);
export const packBooks = (p: Pack): Book[] => known(p.books);

export function topicsOf(id: string): TopicId[] {
  return INFO[id]?.topics ?? [];
}

export function topic(id: TopicId): Topic {
  return TOPICS.find((t) => t.id === id)!;
}

// The order the full list takes by default: the essentials, then each pack's, then the rest
export const RECOMMENDED: string[] = [
  ...ESSENTIALS,
  ...PACKS.flatMap((p) => p.books),
  ...catalog.map((b) => b.id).filter((id) => !ESSENTIALS.includes(id) && !PACKS.some((p) => p.books.includes(id))),
].filter((id, i, all) => book(id) && all.indexOf(id) === i);

export function packOf(id: string): Pack | undefined {
  return PACKS.find((p) => p.books.includes(id));
}

// A book's size in the edition it gets: picked, or the phone's own
export function sizeOf(id: string, picked?: string): number {
  const b = book(id);
  return (b && bytesIn(b, picked)) ?? b?.bytes ?? 0;
}

// The map of a place with its road data, before the download works out the map's exact size. The world to zoom 7 is
// about 190 MB, and a place's streets come to about twice its road data: within a third of what the "map sizes" runs
// measured, but for California, which this puts half again too high.
export function mapBytes(p: Place): number {
  return 190e6 + 2.2 * p.roadsMb * 1e6;
}

export function roadsBytes(p: Place): number {
  return p.roadsMb * 1e6;
}

export type Sort = "recommended" | "smallest" | "name";

// The full list: what matches the words typed and the topic, in the order asked for
export function listOf(o: { topic?: TopicId; words?: string; sort: Sort; ids?: string[] }): string[] {
  const words = (o.words ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const text = (id: string) => {
    const b = book(id);
    const i = INFO[id];
    return [b?.title, b?.why, i?.about, i?.why, ...(i?.inside ?? [])].join(" ").toLowerCase();
  };
  const ids = (o.ids ?? RECOMMENDED).filter(
    (id) => (!o.topic || topicsOf(id).includes(o.topic)) && words.every((w) => text(id).includes(w)),
  );
  if (o.sort === "smallest") return [...ids].sort((a, b) => sizeOf(a) - sizeOf(b));
  if (o.sort === "name") return [...ids].sort((a, b) => (book(a)?.title ?? a).localeCompare(book(b)?.title ?? b));
  return ids;
}

// What the guide downloads once it's done: the essentials, the books of each pack switched on but those left out, in
// the sizes picked, and the map of the place picked
export type Plan = {
  place?: string | null; // a place's id; null for no map for now, undefined till one's picked
  packs: string[]; // switched on
  left: string[]; // left out of a pack that's on
  picked: Record<string, string>; // a book's size picked on its page, by its Kiwix name
};

export const SPARE = 5e8; // room the downloads leave free on the phone, as they do

export function planned(p: Plan): string[] {
  const on = PACKS.filter((x) => p.packs.includes(x.id)).flatMap((x) => x.books.filter((id) => !p.left.includes(id)));
  return [...new Set([...ESSENTIALS, ...on])].filter((id) => book(id));
}

// The bytes still to download of these books: none for one the phone has or is getting
export function bytesToGet(ids: string[], have: Record<string, unknown>, picked: Record<string, string> = {}): number {
  return ids.filter((id) => !have[id]).reduce((sum, id) => sum + sizeOf(id, picked[id]), 0);
}

// What the downloads under way still need room for
export function owed(items: Record<string, Item>): number {
  return Object.entries(items)
    .filter(([, it]) => it.status !== "ready" && it.status !== "failed")
    .reduce((sum, [id, it]) => sum + (it.total ? it.total - it.received : sizeOf(id, it.edition)), 0);
}

// A pack's books that the plan takes, and how much they'd add
export function packPart(pack: Pack, p: Plan, have: Record<string, unknown>) {
  const books = pack.books.filter((id) => book(id) && !p.left.includes(id));
  return { books, bytes: bytesToGet(books, have, p.picked) };
}

// A pack switched on, with all its books, or off
export function switchPack(p: Plan, pack: Pack, on: boolean): Plan {
  return {
    ...p,
    packs: on ? [...new Set([...p.packs, pack.id])] : p.packs.filter((x) => x !== pack.id),
    left: p.left.filter((id) => !pack.books.includes(id)),
  };
}

// One of a pack's books ticked or unticked: the first ticked in a pack that's off switches it on with that book alone,
// and the last unticked switches it off
export function tick(p: Plan, pack: Pack, id: string): Plan {
  const on = p.packs.includes(pack.id);
  const others = pack.books.filter((x) => x !== id);
  if (!on) return { ...switchPack(p, pack, true), left: [...p.left.filter((x) => !pack.books.includes(x)), ...others] };
  const left = p.left.includes(id) ? p.left.filter((x) => x !== id) : [...p.left, id];
  if (pack.books.filter((x) => book(x)).every((x) => left.includes(x))) return switchPack(p, pack, false);
  return { ...p, left };
}

export function ticked(p: Plan, pack: Pack, id: string): boolean {
  return p.packs.includes(pack.id) && !p.left.includes(id);
}
