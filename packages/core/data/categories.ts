// CATEGORY answers: lyric words that belong to a recognisable category → "The {category} mentioned in this song".
const RAW: Record<string, string> = {
  colour: `red blue green yellow purple pink black white gray grey brown gold golden silver violet indigo crimson scarlet teal turquoise
 amber ivory lavender magenta maroon navy cyan beige coral emerald ruby`,
  number: ` eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty
 forty fifty sixty seventy eighty ninety hundred thousand million billion dozen`,
  'day of the week': `monday tuesday wednesday thursday friday saturday sunday `,
  month: `january february april june july august september october november december`,
  city: `london paris tokyo berlin rome madrid vegas chicago miami boston dallas houston nashville memphis detroit atlanta seattle
 dublin vienna moscow sydney brooklyn manhattan harlem hollywood amsterdam barcelona lisbon prague budapest bangkok seoul cairo havana rio
 denver austin phoenix portland vancouver toronto montreal liverpool manchester glasgow belfast `,
  country: `america england france spain italy germany russia china japan india mexico canada brazil ireland scotland wales sweden norway
 denmark finland iceland greece turkey egypt jamaica cuba africa australia peru chile argentina colombia korea vietnam thailand`,
  animal: `dog cat bird horse wolf lion tiger fox deer rabbit snake eagle dove crow raven swan fish shark whale dolphin monkey elephant
 butterfly spider bee bull cow pig sheep goat mouse rat lamb puppy kitten pony duck frog turtle falcon hawk owl sparrow robin crocodile
 panther leopard cheetah zebra giraffe gorilla donkey rooster chicken`,
  drink: `wine beer whiskey whisky vodka tequila rum gin champagne coffee tea water milk juice soda cola brandy bourbon cocktail martini mojito
 margarita lemonade cider scotch cognac liquor `,
  food: `pizza bread cake pie cookie candy chocolate honey sugar butter cheese apple banana lemon strawberry berry coconut pepper
 salt bacon burger chicken steak pasta rice taco sandwich cream coffee jelly pancake waffle popcorn candy grape mango `,
  'part of the body': `heart hand hands eyes eye face head hair lips mouth skin bones bone arms arm legs leg feet foot fingers finger neck
 chest shoulder shoulders brain teeth tongue knees knee hips hip spine nose ears ear throat`,
  vehicle: `car cars truck train plane bike bus taxi boat ship subway rocket motorcycle cadillac chevy ferrari porsche mustang
 limousine limo tractor helicopter ambulance yacht submarine`,
  'type of weather': ` snow storm thunder lightning fog mist hurricane tornado hail frost flood drizzle
 breeze blizzard `,
  planet: `earth mars venus jupiter saturn neptune uranus pluto `,
  instrument: `guitar piano drums violin cello flute trumpet saxophone harp banjo trombone clarinet harmonica ukulele
 tambourine keyboard synth fiddle`,
  'family member': `mother father mama papa mom dad daddy mommy sister brother son daughter grandma grandpa uncle aunt cousin `,
  'time of day': `morning noon afternoon evening night midnight dawn dusk daybreak tonight`,
  season: `spring summer autumn winter`,
  flower: ` roses daisy lily tulip violet orchid sunflower poppy jasmine lotus lavender carnation dandelion `,
  tree: `oak pine maple willow birch palm cedar elm cypress redwood `,
  job: `doctor nurse teacher cowboy soldier pilot sailor captain driver singer dancer lawyer judge police cop
 farmer baker waitress waiter preacher priest pirate`,
  metal: `gold silver steel copper platinum bronze brass `,
  'body of water': `ocean sea river lake pond stream bay creek `,
  'clothing item': `dress shirt jeans jacket coat hat shoes boots socks skirt scarf gloves suit tie sweater hoodie sneakers heels `,
  'kitchen item': `knife fork spoon cup plate bowl pan oven kettle bottle glass`,
  'fictional place': `heaven hell paradise eden wonderland neverland utopia atlantis`,
};

export const CATEGORIES: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [cat, words] of Object.entries(RAW)) for (const w of words.split(/\s+/).filter(Boolean)) if (!m.has(w)) m.set(w, cat);
  return m;
})();

export const CATEGORY_NAMES: readonly string[] = Object.keys(RAW);

/** different ways to say the category, so clues don't all read "A part of the body: …" (first entry = the canonical name) */
export const CATEGORY_LABELS: Record<string, string[]> = {
  colour: ['colour', 'colour word', 'shade'],
  number: ['number', 'number word', 'count'],
  'day of the week': ['day of the week', 'weekday'],
  month: ['month', 'month of the year'],
  city: ['city', 'place name', 'city name'],
  country: ['country', 'place name'],
  animal: ['animal', 'creature', 'animal word'],
  drink: ['drink', 'thing to drink', 'beverage'],
  food: ['food', 'thing to eat', 'food word'],
  'part of the body': ['body part', 'part of the body'],
  vehicle: ['vehicle', 'way to travel', 'form of transport'],
  'type of weather': ['weather word', 'kind of weather', 'weather'],
  planet: ['planet', 'planet in our solar system'],
  instrument: ['instrument', 'musical instrument'],
  'family member': ['family member', 'relative', 'family word'],
  'time of day': ['time of day', 'moment of the day'],
  season: ['season', 'season of the year'],
  flower: ['flower', 'plant', 'flower word'],
  tree: ['tree', 'tree name'],
  job: ['job', 'occupation', 'profession'],
  metal: ['metal', 'metal word'],
  'body of water': ['body of water', 'water word'],
  'clothing item': ['clothing item', 'piece of clothing', 'thing to wear'],
  'kitchen item': ['kitchen item', 'thing in a kitchen'],
  'fictional place': ['imaginary place', 'mythical place'],
};
