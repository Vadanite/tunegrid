// Function words and lyric filler that never make good crossword answers or theme terms.
export const STOPWORDS: ReadonlySet<string> = new Set(
  `a about above after again against all also am an and any are aren't as at be because been before being below between both but by
can cannot could couldn't did didn't do does doesn't doing don't down during each else even ever every few for from further had hadn't has
hasn't have haven't having he her here hers herself him himself his how i i'd i'll i'm i've if in into is isn't it it's its itself just let
let's me more most mustn't my myself no nor not now of off on once one only or other ought our ours ourselves out over own same shan't she
she's should shouldn't so some such than that that's the their theirs them themselves then there these they they'd they'll they're they've
this those through to too under until up upon very was wasn't we we'd we'll we're we've were weren't what what's when where which while who
whom why will with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves
oh ooh ah aah uh huh yeah yea yeh hey ha la na da doo dum woah whoa mm mmm hmm ya em cause cuz til till gonna wanna gotta gimme lemme
ima imma tryna aint ain't dont cant wont im ive ill youre thats whats theres lets don didnt isnt wasnt got get gets getting go goes going
gone say said says see saw know knew known like make made way back still much many may might must shall yes `
    .split(/\s+/)
    .filter(Boolean),
);
