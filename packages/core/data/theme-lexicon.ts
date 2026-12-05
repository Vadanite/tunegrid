// Hand-curated theme lexicon (no AI): topic names (+ aliases after '|') → related words.
// A free-text theme term that matches a topic name/alias expands to the topic's words.
const RAW = `
love|romance|romantic|crush: love loved lover lovers loving heart hearts kiss kisses kissing darling baby sweetheart honey angel desire passion
  adore adored forever together hold holding touch embrace romance romantic valentine marry marriage wedding bride ring promise tender affection
  fall falling falling-in-love crush sweet mine yours soulmate devotion cherish beloved infatuation
heartbreak|breakup|sad|sadness|cry: heartbreak broken breaking break broke tears cry crying cried goodbye leave leaving left gone lonely alone
  hurt hurting pain painful sorrow sad sadness blue misery missing miss over ended end apart lost losing lose regret regrets shattered
  tear teardrops teardrop wound scars grief mourning betrayed cheat cheated liar lies ex divorce
night|nighttime|midnight|after-dark: night nights tonight midnight moon moonlight stars starlight dark darkness shadows shadow evening dusk twilight
  lights neon streetlight city sleepless insomnia late dreaming dream dreams nocturnal owl lamp candle after-dark
summer|beach|sunny|vacation|holiday: summer sun sunshine sunny beach sand waves ocean sea surf swim swimming pool tan sunset hot heat warm
  vacation holiday paradise island palm tropical coast shore flip-flops ice cream lemonade barbecue july august june sunburn sunglasses
winter|snow|christmas|cold: winter snow snowflake snowman cold freezing frozen ice icy frost chill christmas santa reindeer sleigh bells holly mistletoe
  december january february fireplace blanket cozy coat scarf white december eve carol
autumn|fall|leaves: autumn fall leaves october november harvest pumpkin orange rust golden breeze cold rain cider scarecrow halloween
spring|flowers|bloom: spring bloom blossom flowers flower rose roses daisy petals garden april may rain green grow growing seed butterfly bee sunrise easter fresh new
party|club|dance-floor|nightlife: party parties club clubs dance dancing dancefloor floor drink drinks drunk shots tequila vodka bottle bottles champagne
  dj bass beat speakers loud music tonight crowd lights vip bar lit wild turn wasted celebration celebrate
dance|dancing|disco|groove: dance dancing dancer dancers disco groove move moving rhythm shake twist shout step steps swing spin spinning salsa tango waltz
  boogie funk jive floor beat sway hips
road|roadtrip|road-trip|driving|drive: road roads highway drive driving driver car cars truck wheel wheels engine gas street streets mile miles journey
  travel traveling trip ride riding cruise cruising speed fast lane freeway map windows backseat dashboard radio interstate route tires
travel|journey|adventure|wander: travel traveling traveler journey wander wandering roam roaming adventure explore explorer trip flight plane airport
  train ticket passport suitcase bags map compass horizon abroad foreign world around across far away distance
home|house|family: home house homes door doors window windows room kitchen bed roof floor walls family mother father mama papa mom dad brother sister
  son daughter child children grandma grandpa porch backyard garden town hometown neighbor street
weather|storm|rain: weather rain raining rainy rainbow storm stormy thunder lightning wind windy cloud clouds cloudy sky fog mist snow hail hurricane
  tornado flood drizzle sunshine breeze umbrella puddle gray grey
colours|colors|colour|color: red blue green yellow orange purple pink black white gray grey brown gold golden silver violet indigo crimson scarlet
  turquoise teal amber ivory lavender magenta maroon navy color colour colors colours rainbow
numbers|number|counting: one two three four five six seven eight nine ten eleven twelve twenty thirty hundred thousand million zero first second third
  double triple count counting number numbers dozen half
animals|animal|wildlife|zoo: dog cat bird horse wolf lion tiger bear fox deer rabbit snake eagle dove crow raven swan fish shark whale dolphin monkey
  elephant butterfly spider bee bull cow pig sheep goat mouse lamb puppy kitten pony duck frog turtle falcon hawk owl sparrow jungle zoo wild beast
food|eating|hungry|cooking: food eat eating hungry dinner lunch breakfast cake pie cookie candy chocolate honey sugar butter cheese bread apple cherry
  banana lemon peach strawberry pizza burger fries steak salt pepper spice sweet taste tasty delicious kitchen cook cooking dessert feast
drink|drinking|alcohol|booze|cocktail|bar: drink drinks drinking drunk wine beer whiskey whisky vodka tequila rum gin champagne coffee tea cocktail martini
  bourbon brandy scotch bottle glass cup shot shots cheers toast bar bartender tipsy hangover sober thirsty
cities|city|urban|town: city cities street streets downtown uptown skyline tower towers building buildings subway taxi traffic crowd lights neon
  avenue boulevard block corner alley rooftop concrete skyscraper urban metropolis london paris york angeles chicago tokyo vegas
body|bodies: body bodies heart hand hands eyes eye face head hair lips mouth skin bones blood arms legs feet fingers neck chest shoulder shoulders brain
  teeth tongue knees hips spine tears nose ears throat fingertips thighs waist
time|clock|hours: time times clock hour hours minute minutes second seconds day days night nights week weeks month months year years yesterday tomorrow today
  tonight always never forever moment moments past future present ago late early watch
space|cosmos|galaxy|stars|universe: space star stars moon sun planet planets galaxy universe cosmos comet meteor orbit rocket astronaut alien aliens
  mars venus jupiter saturn gravity lunar solar sky heavens infinity
money|rich|wealth|cash: money cash dollar dollars rich poor wealth wealthy gold diamond diamonds bank paid pay price cost cheap broke bills coins coin
  fortune luxury expensive checks check millionaire billionaire penny nickel dime greed
fire|flame|burning: fire fires flame flames burn burning burned smoke ashes ash spark sparks blaze inferno heat hot lighter match candle ember torch wildfire
water|ocean|sea|river: water waters ocean sea river lake wave waves tide tides drown drowning swim swimming rain flood stream creek shore beach deep blue
  harbor boat ship sail sailing anchor current splash pool
freedom|free|escape|rebel: free freedom escape run running runaway rebel rebellion fly flying wings liberty chains break breaking prison jail cage wild
  independent independence outlaw wanderer roam revolution
dreams|dream|hope|wish: dream dreams dreaming dreamer hope hopes wish wishes wishing believe believing imagine imagination fantasy sleep asleep wake awake
  sky star future someday maybe
war|fight|battle|soldier: war wars fight fighting fought battle battles soldier soldiers gun guns army blood weapon sword shield enemy enemies peace
  victory conquer kill killed warrior hero heroes fallen
god|religion|faith|heaven|prayer: god lord jesus heaven hell angel angels devil demon prayer pray praying church faith holy soul souls sin sins sinner
  savior bless blessed amen gospel mercy grace divine paradise
death|dying|grave|ghost: death die dying died dead grave graves ghost ghosts bury buried coffin funeral cemetery skull bones haunted afterlife ashes soul
  reaper corpse bleed
nature|forest|mountains|wild: nature forest woods tree trees mountain mountains valley river field fields meadow grass flower flowers sky wild wilderness
  hill hills canyon desert island lake leaves earth garden jungle cliff
school|college|youth|teen: school class classroom teacher homework teenage teenager teen teens youth young kid kids college prom locker graduation grade
  senior freshman bus lunch playground
youth|young|growing-up|nostalgia: young youth younger childhood child children kid kids innocent teenage teen yesterday memory memories remember remembering
  nostalgia old days past back then growing grow grown
friendship|friends|friend|buddy: friend friends friendship buddy buddies pal brother sister together loyal loyalty crew squad gang team trust companion mate
  mates ally
happiness|happy|joy|smile: happy happiness joy joyful smile smiling laugh laughing laughter glad cheer cheerful sunshine bright delight bliss celebrate fun
  good feeling feel alive wonderful beautiful
anger|angry|rage|hate: anger angry rage mad hate hatred fury furious scream screaming shout shouting fight war burn violent revenge bitter enemy
  trouble danger
power|strong|strength|hero: power powerful strong strength stronger king queen crown throne rule ruler empire legend hero heroes champion win winning winner
  victory fearless brave courage warrior boss
fear|scary|nightmare|afraid: fear afraid scared scary terror nightmare nightmares dark monster monsters ghost shadow shadows panic anxiety trembling shaking
  haunt haunted creep danger
magic|witch|spell|wizard: magic magical spell spells witch witches wizard wizards potion charm enchanted fairy fairytale curse curses voodoo mystic mystery
  miracle crystal moonlight
royalty|king|queen|crown: king queen prince princess crown throne royal kingdom castle palace empire emperor lord lady duke noble majesty
cowboy|western|country|rural: cowboy cowgirl horse horses ranch rodeo boots hat truck dirt road countryside farm barn whiskey texas tennessee nashville
  honky-tonk dusty trail saddle
sea|pirate|sailor|ship: pirate pirates ship ships sailor sailors captain sea ocean treasure anchor sail sailing mast deck harbor island storm voyage
  crew compass navy
sports|game|win|team: game games play playing player players team win winning won lose losing champion championship ball score goal field court race
  running run coach stadium crowd trophy football baseball basketball boxing
music|song|singing|sound: music song songs sing singing singer sound sounds melody harmony rhythm beat radio guitar piano drums bass band band lyrics
  tune tunes record vinyl album playlist headphones concert stage microphone chorus verse
radio|vinyl|retro|oldies: radio vinyl record records turntable needle tape cassette jukebox stereo speaker static dial station fm am oldies retro
  vintage nostalgia
guitar|rock|band|rockstar: rock guitar guitars band bands amp loud roll rockstar stage tour touring drummer bass solo riff metal punk grunge anthem
  rebel leather denim
hip-hop|rap|hiphop|street: rap rapper hip hop mic microphone flow bars rhyme rhymes beats street streets hood block crew cash chain chains grind hustle
  hustler gang brooklyn compton trap
jazz|blues|soul|smooth: jazz blues soul smooth saxophone trumpet piano bar lounge swing groove cool midnight whiskey baby mama railroad
  muddy crossroads
cars|racing|speed|fast: car cars race racing racer speed fast faster engine motor wheels tires drive driving crash highway ferrari porsche cadillac mustang
  chevy ford turbo gas
phone|technology|internet|digital: phone phones call calling text texting message messages screen online internet digital signal wifi network computer
  code robot robots machine machines tech technology battery charge profile social
sleep|dream|bed|tired: sleep sleeping asleep awake wake waking tired bed beds pillow blanket dream dreams nightmare rest lullaby yawn morning insomnia night
morning|sunrise|dawn|wake-up: morning mornings sunrise dawn sunshine wake waking coffee breakfast alarm bright early light daybreak fresh new rooster
sunset|golden-hour|dusk|twilight: sunset sundown dusk twilight evening golden horizon orange pink sky fading setting glow warm
gold|golden|shiny|diamonds: gold golden silver diamond diamonds shine shining shiny glitter sparkle sparkling jewel jewels crystal pearl platinum glow glitter
flowers|roses|garden|petals: flower flowers rose roses petal petals garden daisy lily tulip violet orchid sunflower poppy jasmine lavender bloom blossom
  thorn thorns bouquet
mirror|reflection|identity|self: mirror mirrors reflection face myself yourself identity real fake mask masks pretend skin soul inside self lies truth
secret|mystery|hidden|spy: secret secrets hidden hide hiding mystery mysterious spy whisper whispers silent silence lies truth cover code clue shadow
  undercover
rebel|punk|outlaw|bad: rebel rebellion punk outlaw bad trouble wild crazy rules break breaking riot riots anarchy anarchist rage scream fight
  system authority
girl|girls|woman|women: girl girls woman women lady ladies queen princess baby sister mama mother daughter diva goddess she her
boy|boys|man|men: boy boys man men guy guys gentleman king prince brother father daddy son he him cowboy
home-town|hometown|small-town|memories: hometown town small village street neighbors porch church friends memories remember childhood river old road country
  friday
jealousy|envy|cheating|betrayal: jealous jealousy envy green cheat cheating cheater liar liars lies betray betrayed betrayal fake trust broke broken
  other another watching
loneliness|alone|solitude|isolation: lonely alone loneliness solitude empty emptiness silence silent isolated isolation nobody nowhere distant cold apart
  wall walls room window shadow
change|new|beginning|future: change changes changing new beginning begin begins start starting fresh future tomorrow turn turning page chapter born rebirth
  rise rising grow growing
rain|umbrella|puddles|rainy-day: rain raining rainy drops raindrop storm umbrella puddle puddles wet drip dripping thunder clouds cloudy gray window
paradise|utopia|tropical|island: paradise utopia island islands tropical palm coconut beach lagoon hawaii bali caribbean sunset hammock bungalow
mountain|climb|peak|summit: mountain mountains climb climbing peak summit top hill hills high higher valley cliff rock rocks snow altitude
heaven|angel|sky|clouds: heaven heavenly angel angels sky skies cloud clouds above halo wings light bright divine paradise pearly gates
hell|devil|demon|fire-and-brimstone: hell devil demons demon fire brimstone sin hellfire damned damn evil wicked dark satan lucifer burn burning
city-lights|neon|nightdrive|night-drive: neon lights city skyline highway night drive driving midnight streetlights radio taillights dashboard cruise glow synth
  chrome wheel miles empty dark
space-travel|rocket|astronaut|moon: rocket astronaut moon lunar orbit space launch spaceship starship mars landing gravity weightless ground control major tom
  countdown
robot|machine|android|cyborg: robot robots machine machines android cyborg metal circuit program code binary electric electronic computer artificial wire
  battery steel
`;

export interface Topic {
  name: string;
  aliases: string[];
  words: string[];
}

export const TOPICS: readonly Topic[] = RAW.replace(/\n\s+/g, ' ')
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => {
    const [head, rest] = l.split(/:\s+/, 2);
    const names = head.split('|');
    return { name: names[0], aliases: names.slice(1), words: rest.split(/\s+/).filter(Boolean) };
  });
