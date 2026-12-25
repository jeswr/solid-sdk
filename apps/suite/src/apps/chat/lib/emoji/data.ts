// AUTHORED-BY Claude Opus 5.6
// Written by scripts/make-chat-emoji.mjs: change that and run it again, not this file.
// Data: Unicode emoji-test.txt 16.0 (emoji up to version 15.1) and CLDR 49 English annotations.
// Copyright © 1991-2024 Unicode, Inc. Unicode License v3 (SPDX: Unicode-3.0),
// https://www.unicode.org/license.txt

/** One emoji a line: it, "*" if it takes a skin tone, "=" if it has a woman and a man, its name, more words. */
export const EMOJI_GROUPS: readonly (readonly [label: string, entries: string])[] = [
  [
    "Smileys",
    `😀 grinning face|happy smile
😃 grinning face with big eyes|happy teeth
😄 grinning face with smiling eyes|happy smile laugh
😁 beaming face with smiling eyes|happy grinning
😆 grinning squinting face|laugh haha
😅 grinning face with sweat|phew nervous laugh
🤣 rolling on the floor laughing|lol laugh haha rofl
😂 face with tears of joy|lol laugh haha
🙂 slightly smiling face|happy smile
🙃 upside-down face|hehe
🫠 melting face|hot lol
😉 winking face|flirt slide
😊 smiling face with smiling eyes|happy blush
😇 smiling face with halo|fairy tale
🥰 smiling face with hearts|love romance
😍 smiling face with heart-eyes|love romance
🤩 star-struck|excited grinning
😘 face blowing a kiss|heart love
😗 kissing face|love flirt
☺️ smiling face|happy outlined
😚 kissing face with closed eyes|flirt dating
😙 kissing face with smiling eyes|love flirt
🥲 smiling face with tear|happy joy
😋 face savoring food|full hungry
😛 face with tongue|sweet awesome
😜 winking face with tongue|yolo crazy
🤪 zany face|small large
😝 squinting face with tongue|omg whatever
🤑 money-mouth face|paid
🤗 smiling face with open hands|hug
🤭 face with hand over mouth|secret surprise
🫢 face with open eyes and hand over mouth|omg scared
🫣 face with peeking eye|scared hide
🤫 shushing face|quiet shh
🤔 thinking face|hmm wonder
🫡 saluting face|good luck
🤐 zipper-mouth face|secret quiet
🤨 face with raised eyebrow|surprise disbelief
😐 neutral face|whatever unhappy
😑 expressionless face|not omg
😶 face without mouth|secret quiet
🫥 dotted line face|whatever meh
😶‍🌫️ face in clouds|head fog
😏 smirking face|flirt shade
😒 unamused face|whatever unhappy
🙄 face with rolling eyes|whatever shade
😬 grimacing face|grinning awkward
😮‍💨 face exhaling|smoke blow
🤥 lying face
🫨 shaking face|omg surprise
🙂‍↔️ head shaking horizontally|shake
🙂‍↕️ head shaking vertically|yes
😌 relieved face|peace zen
😔 pensive face|sad disappointed
😪 sleepy face|sad good
🤤 drooling face
😴 sleeping face|tired asleep
😷 face with medical mask|cold doctor
🤒 face with thermometer|sick
🤕 face with head-bandage|hurt injury
🤢 nauseated face|sick gross
🤮 face vomiting|sick throw
🤧 sneezing face|sick fever
🥵 hot face|stroke tongue
🥶 cold face|blue teeth
🥴 woozy face|dizzy drunk
😵 face with crossed-out eyes|dead feels
😵‍💫 face with spiral eyes|omg dizzy
🤯 exploding head|mind blown
🤠 cowboy hat face
🥳 partying face|birthday celebrate
🥸 disguised face|glasses nose
😎 smiling face with sunglasses|cool
🤓 nerd face|smart glasses
🧐 face with monocle|fancy rich
😕 confused face|not sad
🫤 face with diagonal mouth|whatever disappointed
😟 worried face|sad nervous
🙁 slightly frowning face|sad
☹️ frowning face|sad
😮 face with open mouth|wow surprised
😯 hushed face|omg surprised
😲 astonished face|omg shocked
😳 flushed face|dead hot
🥺 pleading face|not sad
🥹 face holding back tears|sad joy
😦 frowning face with open mouth|scary scared
😧 anguished face|unhappy scary
😨 fearful face|scared anxious
😰 anxious face with sweat|blue cold
😥 sad but relieved face|not time
😢 crying face|sad tear
😭 loudly crying face|sad sob
😱 face screaming in fear|scared surprised
😖 confounded face|sad feels
😣 persevering face|headache
😞 disappointed face|sad unhappy
😓 downcast face with sweat|sad cold
😩 weary face|sad feels
😫 tired face|sad feels
🥱 yawning face|whatever night
😤 face with steam from nose|feels unhappy
😡 enraged face|angry mad
😠 angry face|feels unhappy
🤬 face with symbols on mouth|mad pissed
😈 smiling face with horns|fairy tale
👿 angry face with horns|fairy tale
💀 skull|fairy tale
☠️ skull and crossbones|dead monster
💩 pile of poo|comic monster
🤡 clown face
👹 ogre|fairy tale
👺 goblin|fairy tale
👻 ghost|fairy tale
👽 alien|space fairy
👾 alien monster|space fairy
🤖 robot|monster
😺 grinning cat
😸 grinning cat with smiling eyes
😹 cat with tears of joy|laugh lol
😻 smiling cat with heart-eyes|love
😼 cat with wry smile
😽 kissing cat|closed
🙀 weary cat|surprised
😿 crying cat|sad tear
😾 pouting cat
🙈 see-no-evil monkey|gesture omg
🙉 hear-no-evil monkey|gesture forbidden
🙊 speak-no-evil monkey|gesture forbidden
💌 love letter|heart romance
💘 heart with arrow|love emotion
💝 heart with ribbon|emotion kisses
💖 sparkling heart|emotion good
💗 growing heart|emotion excited
💓 beating heart|love emotion
💞 revolving hearts|emotion anniversary
💕 two hearts|love emotion
💟 heart decoration|white emotion
❣️ heart exclamation|mark heavy
💔 broken heart|sad emotion
❤️‍🔥 heart on fire|love burn
❤️‍🩹 mending heart|well
❤️ red heart|love like
🩷 pink heart|love emotion
🧡 orange heart
💛 yellow heart|love emotion
💚 green heart|love emotion
💙 blue heart|love emotion
🩵 light blue heart|love emotion
💜 purple heart|love emotion
🤎 brown heart
🖤 black heart|evil
🩶 grey heart|love emotion
🤍 white heart
💋 kiss mark|heart emotion
💯 hundred points|perfect agree
💢 anger symbol|comic mad
💥 collision|comic boom
💫 dizzy|star comic
💦 sweat droplets|water comic
💨 dashing away|cloud comic
🕳️ hole
💬 speech balloon|comic bubble
👁️‍🗨️ eye in speech bubble|balloon
🗨️ left speech bubble|balloon dialog
🗯️ right anger bubble|mad angry
💭 thought balloon|cloud comic
💤 ZZZ|comic good`,
  ],
  [
    "People",
    `👋* waving hand|hello hi bye
🤚* raised back of hand
🖐️* hand with fingers splayed|raised
✋* raised hand|five high
🖖* vulcan salute|hands
🫱* rightwards hand|hold shake
🫲* leftwards hand|hold shake
🫳* palm down hand|pick drop
🫴* palm up hand|hold catch
🫷* leftwards pushing hand|hold five
🫸* rightwards pushing hand|hold five
👌* OK hand|okay perfect
🤌* pinched fingers|gesture hold
🤏* pinching hand|small amount
✌️* victory hand|peace
🤞* crossed fingers|luck
🫰* hand with index finger and thumb crossed|heart love
🤟* love-you gesture|three
🤘* sign of the horns
🤙* call me hand
👈* backhand index pointing left
👉* backhand index pointing right
👆* backhand index pointing up
🖕* middle finger
👇* backhand index pointing down
☝️* index pointing up|this
🫵* index pointing at the viewer|you
👍* thumbs up|yes good like ok
👎* thumbs down|no bad dislike
✊* raised fist|clenched punch
👊* oncoming fist|rock boom
🤛* left-facing fist
🤜* right-facing fist
👏* clapping hands|well done applause bravo
🙌* raising hands|hooray celebrate
🫶* heart hands|love you
👐* open hands|hug jazz
🤲* palms up together|hands pray
🤝* handshake|shake
🙏* folded hands|thanks please pray sorry
✍️* writing hand
💅* nail polish|whatever done
🤳* selfie|camera
💪* flexed biceps|strong muscle
🦾 mechanical arm|accessibility prosthetic
🦿 mechanical leg|accessibility prosthetic
🦵* leg|kick foot
🦶* foot|kick feet
👂* ear|sound hear
🦻* ear with hearing aid|accessibility
👃* nose|smell
🧠 brain|smart intelligent
🫀 anatomical heart|red pulse
🫁 lungs|organ
🦷 tooth|white teeth
🦴 bone|dog skeleton
👀 eyes|look watching
👁️ eye|one
👅 tongue
👄 mouth|kiss beauty
🫦 biting lip|flirt kiss
👶* baby|newborn young
🧒* child|young kid
👦* boy|child young
👧* girl|zodiac child
🧑* person|adult
👱*= person: blond hair
👨* man|adult bro
🧔*= person: beard|whiskers
👩* woman|adult lady
🧑‍🦰*= person: red hair
🧑‍🦱*= person: curly hair
🧑‍🦳*= person: white hair
🧑‍🦲*= person: bald
🧓* older person|adult wise
👴* old man|adult wise
👵* old woman|adult lady
🙍*= person frowning|gesture disappointed
🙎*= person pouting|disappointed frown
🙅*= person gesturing NO|gesture forbidden
🙆*= person gesturing OK|gesture omg
💁*= person tipping hand|whatever flip
🙋*= person raising hand|gesture question
🧏*= deaf person|gesture accessibility
🙇*= person bowing|gesture meditation
🤦*= person facepalming|oops disbelief
🤷*= person shrugging|dunno whatever
🧑‍⚕️*= health worker|doctor nurse
🧑‍🎓*= student|graduate
🧑‍🏫*= teacher|instructor lecturer
🧑‍⚖️*= judge|law justice
🧑‍🌾*= farmer|gardener rancher
🧑‍🍳*= cook|chef
🧑‍🔧*= mechanic|plumber electrician
🧑‍🏭*= factory worker|assembly industrial
🧑‍💼*= office worker|business architect
🧑‍🔬*= scientist|biologist chemist
🧑‍💻*= technologist|computer coder
🧑‍🎤*= singer|star rock
🧑‍🎨*= artist|palette
🧑‍✈️*= pilot|plane
🧑‍🚀*= astronaut|space rocket
🧑‍🚒*= firefighter|firetruck
👮*= police officer|over law
🕵️*= detective|spy sleuth
💂*= guard|helmet buckingham
🥷* ninja|secret sly
👷*= construction worker|man hat
🫅* person with crown|royal royalty
🤴* prince|fairy tale
👸* princess|fairy tale
👳*= person wearing turban
👲* person with skullcap|hat cap
🧕* woman with headscarf
🤵*= person in tuxedo|wedding formal
👰*= person with veil|wedding
🤰* pregnant woman
🫃* pregnant man|full bloated
🫄* pregnant person|full bloated
🤱* breast-feeding|woman baby
🧑‍🍼*= person feeding baby|newborn nursing
👼* baby angel|fairy tale
🎅* Santa Claus|fairy tale
🤶* Mrs. Claus|fairy tale
🧑‍🎄* Mx Claus|fairy tale
🦸*= superhero|good superpower
🦹*= supervillain|evil superpower
🧙*= mage|magic play
🧚*= fairy|tale myth
🧛*= vampire|halloween scary
🧜*= merperson|fairytale ocean
🧝*= elf|magic myth
🧞= genie|myth lamp
🧟= zombie|dead halloween
🧌 troll|fairy tale
💆*= person getting massage|relax spa
💇*= person getting haircut|cut beauty
🚶*= person walking|man pedestrian
🧍*= person standing
🧎*= person kneeling|knees
🧑‍🦯*= person with white cane|accessibility blind
🧑‍🦼*= person in motorized wheelchair|accessibility
🧑‍🦽*= person in manual wheelchair|accessibility
🏃*= person running|fast racing
💃* woman dancing|dance dancer
🕺* man dancing|dance dancer
🕴️* person in suit levitating|business
👯= people with bunny ears|double dancer
🧖*= person in steamy room|relax spa
🧗*= person climbing|mountain rock
🤺 person fencing
🏇* horse racing|riding racehorse
⛷️ skier|snow
🏂* snowboarder|ski
🏌️*= person golfing|ball green
🏄*= person surfing|ocean beach
🚣*= person rowing boat|fishing canoe
🏊*= person swimming|freestyle swimmer
⛹️*= person bouncing ball|throw athletic
🏋️*= person lifting weights|bodybuilder workout
🚴*= person biking|bike bicycle
🚵*= person mountain biking|bike bicycle
🤸*= person cartwheeling|happy excited
🤼= people wrestling|ring wrestle
🤽*= person playing water polo|swimming
🤾*= person playing handball|ball throw
🤹*= person juggling|balance handle
🧘*= person in lotus position|cross relax
🛀* person taking bath
🛌* person in bed|good night
🧑‍🤝‍🧑* people holding hands|flirt dating
👭* women holding hands|flirt dating
👫* woman and man holding hands|flirt dating
👬* men holding hands|flirt dating
💏* kiss|heart love
👩‍❤️‍💋‍👨* kiss: woman, man
👨‍❤️‍💋‍👨* kiss: man, man
👩‍❤️‍💋‍👩* kiss: woman, woman
💑* couple with heart|love romance
👩‍❤️‍👨* couple with heart: woman, man
👨‍❤️‍👨* couple with heart: man, man
👩‍❤️‍👩* couple with heart: woman, woman
🗣️ speaking head|silhouette
👤 bust in silhouette
👥 busts in silhouette|friends
🫂 people hugging|love hello
👪 family|child
🧑‍🧑‍🧒 family: adult, adult, child
🧑‍🧑‍🧒‍🧒 family: adult, adult, child, child
🧑‍🧒 family: adult, child
🧑‍🧒‍🧒 family: adult, child, child
👣 footprints|clothing walk`,
  ],
  [
    "Nature",
    `🐵 monkey face|banana
🐒 monkey|banana
🦍 gorilla
🦧 orangutan|monkey
🐶 dog face|pet adorbs
🐕 dog|pet animals
🦮 guide dog|accessibility blind
🐕‍🦺 service dog|accessibility
🐩 poodle|dog fluffy
🐺 wolf
🦊 fox
🦝 raccoon|sly
🐱 cat face|pet kitten
🐈 cat|pet animals
🐈‍⬛ black cat|halloween
🦁 lion|zodiac strong
🐯 tiger face|cat big
🐅 tiger|cat big
🐆 leopard|cat big
🐴 horse face|farm
🫎 moose|mammal
🫏 donkey|mammal
🐎 horse|farm racing
🦄 unicorn
🦓 zebra
🦌 deer
🦬 bison|buffalo
🐮 cow face|farm milk
🐂 ox|zodiac farm
🐃 water buffalo|zoo
🐄 cow|farm milk
🐷 pig face|farm bacon
🐖 pig|farm bacon
🐗 boar|pig
🐽 pig nose|farm smell
🐏 ram|zodiac zoo
🐑 ewe|farm female
🐐 goat|zodiac farm
🐪 camel|one desert
🐫 two-hump camel|desert
🦙 llama|wool
🦒 giraffe
🐘 elephant
🦣 mammoth|large extinction
🦏 rhinoceros
🦛 hippopotamus
🐭 mouse face
🐁 mouse|animals
🐀 rat
🐹 hamster|pet
🐰 rabbit face|pet bunny
🐇 rabbit|pet bunny
🐿️ chipmunk
🦫 beaver|teeth
🦔 hedgehog
🦇 bat|vampire
🐻 bear|honey
🐻‍❄️ polar bear|white
🐨 koala|bear under
🐼 panda|bamboo
🦥 sloth|lazy
🦦 otter|fishing
🦨 skunk|stink
🦘 kangaroo|marsupial
🦡 badger|honey
🐾 paw prints|feet
🦃 turkey
🐔 chicken|ornithology
🐓 rooster|ornithology
🐣 hatching chick|baby egg
🐤 baby chick|ornithology
🐥 front-facing baby chick|ornithology newborn
🐦 bird|ornithology
🐧 penguin|ornithology
🕊️ dove|ornithology peace
🦅 eagle|ornithology
🦆 duck|ornithology
🦢 swan|ornithology
🦉 owl|ornithology wise
🦤 dodo|ornithology large
🪶 feather
🦩 flamingo|ornithology tropical
🦚 peacock|ornithology pretty
🦜 parrot|ornithology pirate
🪽 wing|fly flying
🐦‍⬛ black bird|ornithology
🪿 goose|ornithology duck
🐦‍🔥 phoenix|ascend rise
🐸 frog
🐊 crocodile|zoo
🐢 turtle|tortoise
🦎 lizard
🐍 snake|zodiac bearer
🐲 dragon face|fairy tale
🐉 dragon|fairy tale
🦕 sauropod|dinosaur
🦖 T-Rex|dinosaur
🐳 spouting whale|ocean beach
🐋 whale|ocean beach
🐬 dolphin|ocean beach
🦭 seal|ocean lion
🐟 fish|zodiac dinner
🐠 tropical fish
🐡 blowfish|fish
🦈 shark|fish
🐙 octopus|ocean creature
🐚 spiral shell|beach sea
🪸 coral|ocean sea
🪼 jellyfish|ocean sea
🦀 crab|zodiac
🦞 lobster|seafood
🦐 shrimp|food small
🦑 squid|food
🦪 oyster|pearl diving
🐌 snail|garden
🦋 butterfly|insect pretty
🐛 bug|insect garden
🐜 ant|insect garden
🐝 honeybee|insect spring
🪲 beetle|insect bug
🐞 lady beetle|insect garden
🦗 cricket|insect bug
🪳 cockroach|insect pest
🕷️ spider|insect
🕸️ spider web
🦂 scorpion|zodiac
🦟 mosquito|insect pest
🪰 fly|insect pest
🪱 worm
🦠 microbe|science bacteria
💐 bouquet|love plant
🌸 cherry blossom|plant flower
💮 white flower
🪷 lotus|flower peace
🏵️ rosette|plant
🌹 rose|love red
🥀 wilted flower|dying
🌺 hibiscus|plant flower
🌻 sunflower|plant flower
🌼 blossom|plant flower
🌷 tulip|plant flower
🪻 hyacinth|plant flower
🌱 seedling|plant young
🪴 potted plant|house
🌲 evergreen tree|forest christmas
🌳 deciduous tree|green forest
🌴 palm tree|plant beach
🌵 cactus|plant desert
🌾 sheaf of rice|plant ear
🌿 herb|plant leaf
☘️ shamrock|plant irish
🍀 four leaf clover|plant irish
🍁 maple leaf|falling
🍂 fallen leaf|falling autumn
🍃 leaf fluttering in wind|blow
🪹 empty nest|home branch
🪺 nest with eggs|branch
🍄 mushroom|fungus`,
  ],
  [
    "Food",
    `🍇 grapes|fruit
🍈 melon|fruit
🍉 watermelon|fruit
🍊 tangerine|fruit orange
🍋 lemon|fruit citrus
🍋‍🟩 lime|fruit tropical
🍌 banana|fruit
🍍 pineapple|fruit tropical
🥭 mango|food fruit
🍎 red apple|food fruit
🍏 green apple|fruit
🍐 pear|fruit
🍑 peach|fruit
🍒 cherries|red fruit
🍓 strawberry|fruit berry
🫐 blueberries|food fruit
🥝 kiwi fruit|food
🍅 tomato|food fruit
🫒 olive|food
🥥 coconut|palm colada
🥑 avocado|food fruit
🍆 eggplant|vegetable
🥔 potato|food vegetable
🥕 carrot|food vegetable
🌽 ear of corn|farm
🌶️ hot pepper
🫑 bell pepper|food vegetable
🥒 cucumber|food vegetable
🥬 leafy green|salad cabbage
🥦 broccoli|cabbage
🧄 garlic|flavoring
🧅 onion|flavoring
🥜 peanuts|food vegetable
🫘 beans|food small
🌰 chestnut|plant
🫚 ginger root|health beer
🫛 pea pod|vegetable beans
🍄‍🟫 brown mushroom|food vegetable
🍞 bread|food restaurant
🥐 croissant|food breakfast
🥖 baguette bread|food french
🫓 flatbread|food bread
🥨 pretzel
🥯 bagel|breakfast bread
🥞 pancakes|food breakfast
🧇 waffle|breakfast
🧀 cheese wedge
🍖 meat on bone
🍗 poultry leg|hungry bone
🥩 cut of meat|red chop
🥓 bacon|food breakfast
🍔 hamburger|food fast
🍟 french fries|food fast
🍕 pizza|food hungry
🌭 hot dog
🥪 sandwich|bread
🌮 taco|mexican
🌯 burrito|mexican
🫔 tamale|food mexican
🥙 stuffed flatbread|food falafel
🧆 falafel
🥚 egg|food breakfast
🍳 cooking|restaurant over
🥘 shallow pan of food
🍲 pot of food|soup
🫕 fondue|food pot
🥣 bowl with spoon|breakfast
🥗 green salad|food
🍿 popcorn|movie corn
🧈 butter
🧂 salt|mad upset
🥫 canned food
🍱 bento box|food
🍘 rice cracker|food
🍙 rice ball|food
🍚 cooked rice|food
🍛 curry rice|food
🍜 steaming bowl|food chopsticks
🍝 spaghetti|food restaurant
🍠 roasted sweet potato|food
🍢 oden|food restaurant
🍣 sushi|food
🍤 fried shrimp
🍥 fish cake with swirl|food restaurant
🥮 moon cake|autumn festival
🍡 dango|sweet dessert
🥟 dumpling
🥠 fortune cookie
🥡 takeout box|food chopsticks
🍦 soft ice cream|food sweet
🍧 shaved ice|sweet restaurant
🍨 ice cream|food sweet
🍩 doughnut|food sweet
🍪 cookie|sweet dessert
🎂 birthday cake|birthday
🍰 shortcake|sweet dessert
🧁 cupcake|sweet dessert
🥧 pie|fruit meat
🍫 chocolate bar|sweet dessert
🍬 candy|sweet restaurant
🍭 lollipop|food sweet
🍮 custard|sweet dessert
🍯 honey pot|food sweet
🍼 baby bottle|drink milk
🥛 glass of milk|drink
☕ hot beverage|drink morning
🫖 teapot|food drink
🍵 teacup without handle|drink beverage
🍶 sake|bar drink
🍾 bottle with popping cork|bar drink
🍷 wine glass|bar drink
🍸 cocktail glass|bar drink
🍹 tropical drink|bar alcohol
🍺 beer mug|bar drink
🍻 clinking beer mugs|bar drinking
🥂 clinking glasses|drink celebrate
🥃 tumbler glass|shot
🫗 pouring liquid|drink water
🥤 cup with straw|drink water
🧋 bubble tea|food milk
🧃 beverage box|sweet juice
🧉 mate|drink
🧊 ice|cold
🥢 chopsticks
🍽️ fork and knife with plate|cooking eat
🍴 fork and knife|food restaurant
🥄 spoon|eat
🔪 kitchen knife|cooking chef
🫙 jar|empty condiment
🏺 amphora|zodiac drink`,
  ],
  [
    "Travel",
    `🌍 globe showing Europe-Africa|world earth
🌎 globe showing Americas|world earth
🌏 globe showing Asia-Australia|world earth
🌐 globe with meridians|world earth
🗺️ world map
🗾 map of Japan
🧭 compass|direction magnetic
🏔️ snow-capped mountain|cold
⛰️ mountain
🌋 volcano|mountain
🗻 mount fuji
🏕️ camping
🏖️ beach with umbrella
🏜️ desert
🏝️ desert island
🏞️ national park
🏟️ stadium
🏛️ classical building
🏗️ building construction
🧱 brick
🪨 rock|heavy stone
🪵 wood|lumber
🛖 hut|home house
🏘️ houses
🏚️ derelict house|home
🏠 house|heart home
🏡 house with garden|heart home
🏢 office building|city job
🏣 Japanese post office
🏤 post office
🏥 hospital|doctor medicine
🏦 bank
🏨 hotel
🏩 love hotel
🏪 convenience store|hours
🏫 school
🏬 department store
🏭 factory
🏯 Japanese castle
🏰 castle
💒 wedding|romance chapel
🗼 Tokyo tower
🗽 Statue of Liberty|new
⛪ church|religion cross
🕌 mosque|religion islam
🛕 hindu temple
🕍 synagogue|religion judaism
⛩️ shinto shrine|religion
🕋 kaaba|religion islam
⛲ fountain
⛺ tent|camping
🌁 foggy
🌃 night with stars
🏙️ cityscape
🌄 sunrise over mountains|morning
🌅 sunrise|morning
🌆 cityscape at dusk|sun sunset
🌇 sunset|dusk
🌉 bridge at night
♨️ hot springs|steaming
🎠 carousel horse|entertainment
🛝 playground slide|playing park
🎡 ferris wheel|park amusement
🎢 roller coaster|park amusement
💈 barber pole|cut haircut
🎪 circus tent
🚂 locomotive|travel railway
🚃 railway car|travel train
🚄 high-speed train|railway shinkansen
🚅 bullet train|travel railway
🚆 train|railway arrived
🚇 metro|travel
🚈 light rail|arrived monorail
🚉 station|railway train
🚊 tram|trolleybus
🚝 monorail|vehicle
🚞 mountain railway|car trip
🚋 tram car|bus trolleybus
🚌 bus|vehicle school
🚍 oncoming bus|cars
🚎 trolleybus|bus tram
🚐 minibus|vehicle bus
🚑 ambulance|vehicle emergency
🚒 fire engine|truck
🚓 police car
🚔 oncoming police car
🚕 taxi|car vehicle
🚖 oncoming taxi|yellow cars
🚗 automobile|car vehicle
🚘 oncoming automobile|car vehicle
🚙 sport utility vehicle|car drive
🛻 pickup truck|car automobile
🚚 delivery truck|car vehicle
🚛 articulated lorry|car vehicle
🚜 tractor|vehicle
🏎️ racing car
🏍️ motorcycle|racing
🛵 motor scooter
🦽 manual wheelchair|accessibility
🦼 motorized wheelchair|accessibility
🛺 auto rickshaw
🚲 bicycle|bike cycle
🛴 kick scooter
🛹 skateboard|board
🛼 roller skate
🚏 bus stop
🛣️ motorway
🛤️ railway track|train
🛢️ oil drum
⛽ fuel pump|station
🛞 wheel|circle car
🚨 police car light|siren emergency
🚥 horizontal traffic light|intersection signal
🚦 vertical traffic light|intersection signal
🛑 stop sign
🚧 construction
⚓ anchor|ship
🛟 ring buoy|swim safety
⛵ sailboat|boat sea
🛶 canoe|boat
🚤 speedboat|travel boat
🛳️ passenger ship
⛴️ ferry|boat passenger
🛥️ motor boat
🚢 ship|travel boat
✈️ airplane|travel plane
🛩️ small airplane|plane aeroplane
🛫 airplane departure|plane aeroplane
🛬 airplane arrival|plane aeroplane
🪂 parachute
💺 seat|chair
🚁 helicopter|vehicle travel
🚟 suspension railway
🚠 mountain cableway|ski lift
🚡 aerial tramway|car cable
🛰️ satellite|space
🚀 rocket|launch fast
🛸 flying saucer|aliens
🛎️ bellhop bell|hotel
🧳 luggage|travel bag
⌛ hourglass done|time timer
⏳ hourglass not done|yolo hours
⌚ watch|clock time
⏰ alarm clock|time hours
⏱️ stopwatch|clock time
⏲️ timer clock
🕰️ mantelpiece clock|time
🕛 twelve o’clock|time
🕧 twelve-thirty|clock time
🕐 one o’clock|time
🕜 one-thirty|clock time
🕑 two o’clock|time
🕝 two-thirty|clock time
🕒 three o’clock|time
🕞 three-thirty|clock time
🕓 four o’clock|time
🕟 four-thirty|clock time
🕔 five o’clock|time
🕠 five-thirty|clock time
🕕 six o’clock|time
🕡 six-thirty|clock
🕖 seven o’clock
🕢 seven-thirty|clock
🕗 eight o’clock|time
🕣 eight-thirty|clock time
🕘 nine o’clock|time
🕤 nine-thirty|clock time
🕙 ten o’clock
🕥 ten-thirty|clock time
🕚 eleven o’clock|time
🕦 eleven-thirty|clock time
🌑 new moon|space dark
🌒 waxing crescent moon|space dreams
🌓 first quarter moon|space
🌔 waxing gibbous moon|space
🌕 full moon|space
🌖 waning gibbous moon|space
🌗 last quarter moon|space
🌘 waning crescent moon|space
🌙 crescent moon|space ramadan
🌚 new moon face|space
🌛 first quarter moon face|space
🌜 last quarter moon face|dreams
🌡️ thermometer
☀️ sun|space bright
🌝 full moon face|bright
🌞 sun with face|beach bright
🪐 ringed planet
⭐ star|white medium
🌟 glowing star|night win
🌠 shooting star|space night
🌌 milky way|space
☁️ cloud
⛅ sun behind cloud
⛈️ cloud with lightning and rain|thunder
🌤️ sun behind small cloud
🌥️ sun behind large cloud
🌦️ sun behind rain cloud
🌧️ cloud with rain
🌨️ cloud with snow|cold
🌩️ cloud with lightning
🌪️ tornado|cloud
🌫️ fog|cloud
🌬️ wind face|cloud blow
🌀 cyclone|dizzy
🌈 rainbow|transgender gay
🌂 closed umbrella|clothing rain
☂️ umbrella|clothing rain
☔ umbrella with rain drops|clothing
⛱️ umbrella on ground|sun rain
⚡ high voltage|electric lightning
❄️ snowflake|cold
☃️ snowman|man cold
⛄ snowman without snow|man cold
☄️ comet|space
🔥 fire|hot lit great
💧 droplet|sad water
🌊 water wave|ocean surf`,
  ],
  [
    "Activities",
    `🎃 jack-o-lantern|halloween pumpkin
🎄 Christmas tree
🎆 fireworks|entertainment boom
🎇 sparkler|boom fireworks
🧨 firecracker|fireworks pop
✨ sparkles|star magic
🎈 balloon|birthday celebrate
🎉 party popper|congratulations celebrate hooray
🎊 confetti ball|celebrate woohoo
🎋 tanabata tree
🎍 pine decoration|plant bamboo
🎎 Japanese dolls|festival
🎏 carp streamer
🎐 wind chime|bell
🎑 moon viewing ceremony
🧧 red envelope|money good
🎀 ribbon
🎁 wrapped gift|box surprise
🎗️ reminder ribbon
🎟️ admission tickets
🎫 ticket|admission
🎖️ military medal|award
🏆 trophy|win prize
🏅 sports medal|gold award
🥇 1st place medal|gold first
🥈 2nd place medal|silver
🥉 3rd place medal
⚽ soccer ball|football
⚾ baseball|ball
🥎 softball|ball sports
🏀 basketball|ball
🏐 volleyball|ball
🏈 american football|ball bowl
🏉 rugby football|ball
🎾 tennis|ball racquet
🥏 flying disc
🎳 bowling|ball
🏏 cricket game|ball bat
🏑 field hockey|ball stick
🏒 ice hockey|stick
🥍 lacrosse|ball stick
🏓 ping pong|ball paddle
🏸 badminton|birdie racquet
🥊 boxing glove
🥋 martial arts uniform
🥅 goal net
⛳ flag in hole|golf
⛸️ ice skate
🎣 fishing pole|entertainment
🤿 diving mask|scuba
🎽 running shirt|athletics
🎿 skis|snow
🛷 sled|snow
🥌 curling stone|rock
🎯 bullseye|entertainment target
🪀 yo-yo|toy
🪁 kite|fly soar
🔫 water pistol
🎱 pool 8 ball|eight
🔮 crystal ball|fairy tale
🪄 magic wand|witch wizard
🎮 video game|entertainment
🕹️ joystick|video
🎰 slot machine
🎲 game die|entertainment
🧩 puzzle piece|clue
🧸 teddy bear|stuffed toy
🪅 piñata|celebrate candy
🪩 mirror ball|dance
🪆 nesting dolls
♠️ spade suit|card
♥️ heart suit|emotion card
♦️ diamond suit|card
♣️ club suit|card
♟️ chess pawn
🃏 joker|card wildcard
🀄 mahjong red dragon
🎴 flower playing cards
🎭 performing arts|entertainment mask
🖼️ framed picture|art painting
🎨 artist palette|entertainment painting
🧵 thread|needle sewing
🪡 sewing needle|thread
🧶 yarn|ball
🪢 knot|tie`,
  ],
  [
    "Objects",
    `👓 glasses|clothing eyewear
🕶️ sunglasses|glasses dark
🥽 goggles|swimming protection
🥼 lab coat|white clothes
🦺 safety vest|emergency
👔 necktie|clothing shirt
👕 t-shirt|clothing blue
👖 jeans|clothing blue
🧣 scarf|cold bundle
🧤 gloves
🧥 coat|cold bundle
🧦 socks
👗 dress|clothing clothes
👘 kimono|clothing
🥻 sari|clothing dress
🩱 one-piece swimsuit|suit bathing
🩲 briefs|suit bathing
🩳 shorts|suit bathing
👙 bikini|clothing beach
👚 woman’s clothes|clothing dress
🪭 folding hand fan|flirt hot
👛 purse|clothing clothes
👜 handbag|clothing clothes
👝 clutch bag|clothing clothes
🛍️ shopping bags|hotel
🎒 backpack|education school
🩴 thong sandal|beach shoe
👞 man’s shoe|clothing clothes
👟 running shoe|clothing clothes
🥾 hiking boot|shoe brown
🥿 flat shoe|ballet
👠 high-heeled shoe|woman clothing
👡 woman’s sandal|clothing
🩰 ballet shoes|dance
👢 woman’s boot|clothing clothes
🪮 hair pick|groom
👑 crown|clothing family
👒 woman’s hat|clothing clothes
🎩 top hat|clothing clothes
🎓 graduation cap|clothing hat
🧢 billed cap|hat baseball
🪖 military helmet|soldier war
⛑️ rescue worker’s helmet|cross hat
📿 prayer beads|clothing religion
💄 lipstick|date makeup
💍 ring|diamond romance
💎 gem stone|money diamond
🔇 muted speaker|sound quiet
🔈 speaker low volume|sound soft
🔉 speaker medium volume|sound
🔊 speaker high volume|music sound
📢 loudspeaker|sound communication
📣 megaphone|sound
📯 postal horn
🔔 bell|sound break
🔕 bell with slash|not forbidden
🎼 musical score|note
🎵 musical note|sound
🎶 musical notes|sound
🎙️ studio microphone|music
🎚️ level slider|music
🎛️ control knobs|music
🎤 microphone|music sound
🎧 headphone|sound
📻 radio|entertainment video
🎷 saxophone|music instrument
🪗 accordion|music box
🎸 guitar|music instrument
🎹 musical keyboard|instrument
🎺 trumpet|music instrument
🎻 violin|music instrument
🪕 banjo|music
🥁 drum|music
🪘 long drum|instrument beat
🪇 maracas|music instrument
🪈 flute|music instrument
📱 mobile phone|communication telephone
📲 mobile phone with arrow|communication telephone
☎️ telephone
📞 telephone receiver|communication
📟 pager|communication
📠 fax machine|communication
🔋 battery
🪫 low battery|power
🔌 electric plug
💻 laptop|computer office
🖥️ desktop computer
🖨️ printer|computer
⌨️ keyboard|computer
🖱️ computer mouse
🖲️ trackball|computer
💽 computer disk|optical
💾 floppy disk|computer
💿 optical disk|computer
📀 dvd|computer disk
🧮 abacus
🎥 movie camera|cinema film
🎞️ film frames|movie cinema
📽️ film projector|video movie
🎬 clapper board|movie
📺 television|video
📷 camera|video tbt
📸 camera with flash|video
📹 video camera|tbt
📼 videocassette|old school
🔍 magnifying glass tilted left|science lab
🔎 magnifying glass tilted right|science lab
🕯️ candle
💡 light bulb|comic electric
🔦 flashlight|electric
🏮 red paper lantern|bar restaurant
🪔 diya lamp|oil
📔 notebook with decorative cover|education book
📕 closed book|education
📖 open book|education library
📗 green book|education library
📘 blue book|education library
📙 orange book|education library
📚 books|education school
📓 notebook
📒 ledger|notebook
📃 page with curl|paper document
📜 scroll|paper
📄 page facing up|paper document
📰 newspaper|communication paper
🗞️ rolled-up newspaper|paper
📑 bookmark tabs|mark
🔖 bookmark|mark
🏷️ label|tag
💰 money bag|bank cash
🪙 coin|money dollar
💴 yen banknote|currency money
💵 dollar banknote|currency money
💶 euro banknote|currency money
💷 pound banknote|currency money
💸 money with wings|note bank
💳 credit card|money bank
🧾 receipt|proof
💹 chart increasing with yen|currency money
✉️ envelope|letter email
📧 e-mail|letter
📨 incoming envelope|mail letter
📩 envelope with arrow|communication mail
📤 outbox tray|box mail
📥 inbox tray|box mail
📦 package|communication box
📫 closed mailbox with raised flag|communication postbox
📪 closed mailbox with lowered flag|postbox
📬 open mailbox with raised flag|postbox
📭 open mailbox with lowered flag|postbox
📮 postbox|mail mailbox
🗳️ ballot box with ballot
✏️ pencil
✒️ black nib|pen
🖋️ fountain pen
🖊️ pen
🖌️ paintbrush|painting
🖍️ crayon
📝 memo|communication notes
💼 briefcase|office
📁 file folder
📂 open file folder
🗂️ card index dividers
📅 calendar|date
📆 tear-off calendar
🗒️ spiral notepad|pad
🗓️ spiral calendar|pad
📇 card index|old school
📈 chart increasing|right graph
📉 chart decreasing|graph data
📊 bar chart|graph data
📋 clipboard|notes
📌 pushpin|pin
📍 round pushpin|map pin
📎 paperclip
🖇️ linked paperclips
📏 straight ruler|angle math
📐 triangular ruler|triangle set
✂️ scissors|paper cut
🗃️ card file box
🗄️ file cabinet|paper
🗑️ wastebasket|can
🔒 locked|closed
🔓 unlocked|lock
🔏 locked with pen|ink nib
🔐 locked with key|closed bike
🔑 key|lock unlock
🗝️ old key|lock clue
🔨 hammer|home improvement
🪓 axe|chop wood
⛏️ pick|hammer
⚒️ hammer and pick
🛠️ hammer and wrench|spanner
🗡️ dagger|knife
⚔️ crossed swords
💣 bomb|comic hot
🪃 boomerang
🏹 bow and arrow|zodiac archer
🛡️ shield
🪚 carpentry saw|cut lumber
🔧 wrench|home improvement
🪛 screwdriver
🔩 nut and bolt|home improvement
⚙️ gear
🗜️ clamp
⚖️ balance scale|zodiac justice
🦯 white cane|accessibility blind
🔗 link
⛓️‍💥 broken chain|break breaking
⛓️ chains
🪝 hook|point catch
🧰 toolbox|red box
🧲 magnet|negative
🪜 ladder|climb
⚗️ alembic|chemistry
🧪 test tube|science lab
🧫 petri dish|lab biologist
🧬 dna|biologist life
🔬 microscope|science lab
🔭 telescope|science contact
📡 satellite antenna|science contact
💉 syringe|doctor sick
🩸 drop of blood|medicine injury
💊 pill|doctor sick
🩹 adhesive bandage
🩼 crutch|stick cane
🩺 stethoscope|heart doctor
🩻 x-ray|doctor medical
🚪 door|back closet
🛗 elevator|accessibility lift
🪞 mirror|makeup
🪟 window|frame fresh
🛏️ bed|hotel sleep
🛋️ couch and lamp|hotel
🪑 chair|seat
🚽 toilet|bathroom
🪠 plunger|toilet cup
🚿 shower|water
🛁 bathtub
🪤 mouse trap|cheese
🪒 razor|sharp shave
🧴 lotion bottle
🧷 safety pin|rock
🧹 broom|witch cleaning
🧺 basket
🧻 roll of paper|toilet
🪣 bucket|pail
🧼 soap|bar bathing
🫧 bubbles|clean pearl
🪥 toothbrush|teeth bathroom
🧽 sponge|cleaning
🧯 fire extinguisher
🛒 shopping cart|trolley
🚬 cigarette|smoking
⚰️ coffin|dead vampire
🪦 headstone|dead grave
⚱️ funeral urn|death
🧿 nazar amulet|blue
🪬 hamsa|palm fortune
🗿 moai|travel statue
🪧 placard|sign card
🪪 identification card|document`,
  ],
  [
    "Symbols",
    `🏧 ATM sign|money bank
🚮 litter in bin sign
🚰 potable water|drinking
♿ wheelchair symbol
🚹 men’s room|man toilet
🚺 women’s room|woman toilet
🚻 restroom|toilet bathroom
🚼 baby symbol
🚾 water closet|toilet bathroom
🛂 passport control
🛃 customs|packing
🛄 baggage claim|travel plane
🛅 left luggage|baggage case
⚠️ warning
🚸 children crossing|pedestrian traffic
⛔ no entry|forbidden prohibited
🚫 prohibited|not forbidden
🚳 no bicycles|forbidden prohibited
🚭 no smoking|forbidden prohibited
🚯 no littering|forbidden prohibited
🚱 non-potable water|prohibited
🚷 no pedestrians|forbidden prohibited
📵 no mobile phones|forbidden prohibited
🔞 no one under eighteen|forbidden prohibited
☢️ radioactive|sign
☣️ biohazard|sign
⬆️ up arrow|direction cardinal
↗️ up-right arrow|direction intercardinal
➡️ right arrow|direction cardinal
↘️ down-right arrow|direction intercardinal
⬇️ down arrow|direction cardinal
↙️ down-left arrow|direction intercardinal
⬅️ left arrow|direction cardinal
↖️ up-left arrow|direction intercardinal
↕️ up-down arrow
↔️ left-right arrow
↩️ right arrow curving left
↪️ left arrow curving right
⤴️ right arrow curving up
⤵️ right arrow curving down
🔃 clockwise vertical arrows|refresh
🔄 counterclockwise arrows button|again anticlockwise
🔙 BACK arrow
🔚 END arrow
🔛 ON! arrow|mark
🔜 SOON arrow|omw
🔝 TOP arrow|homie
🛐 place of worship|religion pray
⚛️ atom symbol
🕉️ om|religion
✡️ star of David|religion judaism
☸️ wheel of dharma|religion
☯️ yin yang|religion
✝️ latin cross|religion
☦️ orthodox cross|religion
☪️ star and crescent|religion islam
☮️ peace symbol
🕎 menorah|religion judaism
🔯 dotted six-pointed star|fortune judaism
🪯 khanda|religion
♈ Aries|zodiac horoscope
♉ Taurus|zodiac horoscope
♊ Gemini|zodiac horoscope
♋ Cancer|zodiac horoscope
♌ Leo|zodiac horoscope
♍ Virgo|zodiac horoscope
♎ Libra|zodiac horoscope
♏ Scorpio|zodiac horoscope
♐ Sagittarius|zodiac horoscope
♑ Capricorn|zodiac horoscope
♒ Aquarius|zodiac water
♓ Pisces|zodiac horoscope
⛎ Ophiuchus|zodiac bearer
🔀 shuffle tracks button|arrow crossed
🔁 repeat button|arrow clockwise
🔂 repeat single button|arrow clockwise
▶️ play button|arrow right
⏩ fast-forward button|arrow double
⏭️ next track button|arrow triangle
⏯️ play or pause button|arrow right
◀️ reverse button|arrow triangle
⏪ fast reverse button|arrow double
⏮️ last track button|arrow triangle
🔼 upwards button|arrow red
⏫ fast up button|arrow double
🔽 downwards button|arrow red
⏬ fast down button|arrow double
⏸️ pause button|double bar
⏹️ stop button|square
⏺️ record button|circle
⏏️ eject button
🎦 cinema|camera movie
🔅 dim button|low brightness
🔆 bright button
📶 antenna bars|communication telephone
🛜 wireless|computer internet
📳 vibration mode|communication telephone
📴 mobile phone off|telephone cell
♀️ female sign|woman
♂️ male sign|man
⚧️ transgender symbol
✖️ multiply|sign multiplication
➕ plus
➖ minus|sign heavy
➗ divide|sign heavy
🟰 heavy equals sign|equality math
♾️ infinity|universal
‼️ double exclamation mark|punctuation
⁉️ exclamation question mark|punctuation interrobang
❓ red question mark|punctuation
❔ white question mark|punctuation outlined
❕ white exclamation mark|punctuation bang
❗ red exclamation mark|punctuation bang
〰️ wavy dash|punctuation
💱 currency exchange|money bank
💲 heavy dollar sign|currency money
⚕️ medical symbol|medicine
♻️ recycling symbol
⚜️ fleur-de-lis|knights
🔱 trident emblem|ship anchor
📛 name badge
🔰 Japanese symbol for beginner|green chevron
⭕ hollow red circle|large heavy
✅ check mark button|done yes tick
☑️ check box with check|done tick
✔️ check mark|heavy done
❌ cross mark|no wrong
❎ cross mark button|square multiplication
➰ curly loop
➿ double curly loop
〽️ part alternation mark
✳️ eight-spoked asterisk
✴️ eight-pointed star
❇️ sparkle
©️ copyright
®️ registered
™️ trade mark
#️⃣ keycap: #
*️⃣ keycap: *
0️⃣ keycap: 0|zero
1️⃣ keycap: 1|one
2️⃣ keycap: 2|two
3️⃣ keycap: 3|three
4️⃣ keycap: 4|four
5️⃣ keycap: 5|five
6️⃣ keycap: 6|six
7️⃣ keycap: 7|seven
8️⃣ keycap: 8|eight
9️⃣ keycap: 9|nine
🔟 keycap: 10
🔠 input latin uppercase|letters
🔡 input latin lowercase|letters
🔢 input numbers
🔣 input symbols
🔤 input latin letters
🅰️ A button (blood type)
🆎 AB button (blood type)
🅱️ B button (blood type)
🆑 CL button
🆒 COOL button
🆓 FREE button
ℹ️ information
🆔 ID button
Ⓜ️ circled M
🆕 NEW button
🆖 NG button
🅾️ O button (blood type)
🆗 OK button
🅿️ P button
🆘 SOS button|help
🆙 UP! button|mark
🆚 VS button
🈁 Japanese “here” button|katakana
🈂️ Japanese “service charge” button|katakana
🈷️ Japanese “monthly amount” button|ideograph
🈶 Japanese “not free of charge” button|ideograph
🈯 Japanese “reserved” button|ideograph
🉐 Japanese “bargain” button|ideograph
🈹 Japanese “discount” button|ideograph
🈚 Japanese “free of charge” button|ideograph
🈲 Japanese “prohibited” button|ideograph
🉑 Japanese “acceptable” button|ideograph
🈸 Japanese “application” button|ideograph
🈴 Japanese “passing grade” button|ideograph
🈳 Japanese “vacancy” button|ideograph
㊗️ Japanese “congratulations” button|ideograph
㊙️ Japanese “secret” button|ideograph
🈺 Japanese “open for business” button|ideograph
🈵 Japanese “no vacancy” button|ideograph
🔴 red circle
🟠 orange circle
🟡 yellow circle
🟢 green circle
🔵 blue circle
🟣 purple circle
🟤 brown circle
⚫ black circle
⚪ white circle
🟥 red square|card penalty
🟧 orange square
🟨 yellow square|card penalty
🟩 green square
🟦 blue square
🟪 purple square
🟫 brown square
⬛ black large square
⬜ white large square
◼️ black medium square
◻️ white medium square
◾ black medium-small square
◽ white medium-small square
▪️ black small square
▫️ white small square
🔶 large orange diamond
🔷 large blue diamond
🔸 small orange diamond
🔹 small blue diamond
🔺 red triangle pointed up
🔻 red triangle pointed down
💠 diamond with a dot|comic
🔘 radio button
🔳 white square button|outlined
🔲 black square button`,
  ],
  [
    "Flags",
    `🏁 chequered flag|racing win
🚩 triangular flag|construction golf
🎌 crossed flags
🏴 black flag
🏳️ white flag
🏳️‍🌈 rainbow flag|transgender gay
🏳️‍⚧️ transgender flag|white blue
🏴‍☠️ pirate flag|treasure
🏴󠁧󠁢󠁥󠁮󠁧󠁿 flag: England
🏴󠁧󠁢󠁳󠁣󠁴󠁿 flag: Scotland
🏴󠁧󠁢󠁷󠁬󠁳󠁿 flag: Wales`,
  ],
];
/** The countries and regions with a flag. */
export const FLAG_REGIONS =
  "AC AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CP CR CU CV CW CX CY CZ DE DG DJ DK DM DO DZ EA EC EE EG EH ER ES ET EU FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU IC ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM UN US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW";
