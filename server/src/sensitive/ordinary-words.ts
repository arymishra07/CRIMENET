/**
 * Everyday words of case files. When one of them sounds like a protected name it is still only the word:
 * "many" is not Mani, "देखा" (saw) is not Rekha. A name on record that is itself such a word is masked as before.
 */
const ENGLISH = `
about above accept account accused across acre action active actual address admit advance after again against agree alarm alive allow alone
along already also alter although always amount angle angry animal annex another answer apart appeal appear apply april area arise army arrest arrive
article aside asset assist attach attack attend audit august aunt author avail aware away back badly bail balance band bank bare base basic basis batch
battery beard bear beat because become been before began begin behind being believe belong below bench beside best better between beyond bill birth
bitter black blade blame blood blow blue board body bond book border born both bottle bottom bought branch brass bread break bribe brick bridge brief
bring broke brother brown build building built bullet burden burn burnt business busy butter button buyer cabin cable call came camera canal cancel card
care carry case cash caste cause caution cell cement centre certain chain chair chance change charge chart chase cheap cheat check chest chief child
choice civil claim class clean clear clerk clock close cloth coast code coin cold collar colony colour column come common company complete concern
confirm consent contact contain content copy corner cost cotton could count country county couple course court cousin cover crack crime criminal crop
cross crowd crown cruel culprit currency current custody damage danger dark data date dated daughter dead deal dealt dear death debit debt december
decide declare deed deep defence delay deliver delta demand deny deposit depth desk detail device dial diary died diesel dinner direct dirty disease
district divide doctor document door double doubt down dozen draft drain draw dream dress drink drive driver drop drug during duty each early earn earth
east easy eight either elder eleven empty enemy engine enough enter entire entry envelope equal error escape estate even evening event ever every
evidence exact exam except exit expert extra face fact fail faint fair faith fake fall false family famous farm farmer fast father fault favour fear
february fence fever field fifteen fifty fight figure file fill final find fine finger finish fire firm first five fixed flat flee floor flour follow
food foot force forest forged form formal former forty forward found four frame fraud free fresh friday friend from front fruit full fund further future
garden gate gave general gift girl give given glass goes gold gone good goods grain grand grant great green grey ground group guard guest guide gun
habit hair half hall hand happen happy hard harm hate have head health hear heard heart heat heavy height held help hence here hereby hidden high hill
hire hold hole holiday home honest horse hospital hotel hour house human hundred hungry hurry hurt husband idea identity idle ignore illegal image
income india indian infant inform injury inner inquiry inside instead insure intent into iron issue item january jewel join joint judge july june jury
just keep kept kill kind kitchen knee knew knife knock know known labour lady lane large last late later latter laundry lawyer lead learn lease least
leather leave left legal lend length less letter level licence light like limit line liquor list listen little live loan local lock long look loose lorry
lose loss lost loud love lower lunch machine made mail main major make male manage manager manner manual many march margin mark market marry mask
master matter maybe mean means meant measure media medical meet member memo memory mental mention merit message metal metre middle might mile milk mind
mine minor minute mirror miss mobile model moment monday money month moral more morning most mother motive motor mouth move much murder must name narrow
nature near neat neck need neither nephew nerve never news next niece night nine nobody noise none noon normal north nose note nothing notice number
nurse oath object oblige occupy occur october offence offer office officer often once only open opinion oral order organ other ought ounce outer
output outside over owner pack page paid pain paint pair panel panic paper parcel parent park part party pass past path pattern payment peace penal
penalty people perhaps period permit person petrol phone photo picture piece pillar pink pipe place plain plaint plan plant plastic plate play plea
plead please plenty plot pocket point poison police policy pond poor port post pound power present press pretty price primary print prior prison private
prize problem profit promise proof proper property prove public pull punish pure purity purpose purse push quarrel quarter query quick quiet quite rail
railway rain raise range rape rapid rare rarely rate rather reach read ready real really rear reason receipt receive recent record recover reduce refer
refuse regard region relate relative release rely remain remand remark remedy remind remove rent repair repay reply report rescue rest result retail
return reveal reward rice rich ride rifle right ring riot rise risk river road robbery roof room root rope rough round route routine row royal rubber rule
rumour running rupee rupees rural safe safety said sale salary same sample sand sanity saturday save saving scale scene school score scooter seal search
season seat second secret section secure security seek seen seize seizure self sell send senior sense sent september serial series serious serve service
settle seven several severe shall shame shape share sharp sheet shift ship shirt shock shoe shop shore short shot should shout show shut sick side sight
sign signal silence silent silver similar simple since single sister site situate sixty size skill skin sleep slip slow small smart smell smoke social
soft soil sold solid some someone son soon sorry sort sound source south space spare speak special speed spend spent spot staff stage stair stamp stand
standard star start state station stay steal steel step stick still stock stolen stone stop store story strange street strict strike strong student
study stuff submit such sudden suffer sugar suicide suit sum summary summon sunday supply support surety surname survey suspect sweet swell table take
taken talk tall tank target task taxi teach teacher team tear tell temple tenant tender term test text than thank that their them then there these they
thick thief thin thing think third thirty this those though threat three throat throw thumb thus ticket tied tight till time tired title today together
told tonight took tool total touch toward tower town track trade trader train transfer travel tray treat tree trial tribal tribe trip trouble truck true
trust truth tuesday turn twelve twenty twice type uncle under union unit unity unless until upon upper urban urgent used useful usual valid value van
various vary vehicle vendor verbal verify very victim video view village visit voice vote wages wait walk wall want ward warn warrant wash waste watch
water weak weapon wear wednesday week weight well went were west what wheat wheel when where which while white whole whom whose wide widow wife will
window wine winter wire wise wish with within without witness woman women wood word work worker world worry worth would wound wrap write written wrong
yard yarn year yellow yesterday yield young your youth zero zone`;
const HINDI = `
अगर अचानक अदालत अधिक अधिकारी अनुसार अन्दर अंदर अन्य अपना अपनी अपने अपराध अब अभी अभियुक्त अलग अस्पताल आई आए आकर आगे आज आठ आता आती आते आदमी आदि आने आप आपका आपकी आपके
आया आये आयु आरोप आरोपी आवाज आवेदन आसपास इधर इलाका इलाके इलाज इस इसके इसलिए इसका इसकी इसे उधर उन उनका उनकी उनके उन्हें उम्र उस उसका उसकी उसके उसने उसे ऊपर एक ऐसा ऐसे और कई कब कभी कम
कमरा कमरे कर करके करता करती करते करना करने कराया करीब कल कहा कहां कहाँ कही कहीं कागज काफी काम कार कारण कार्य कार्यवाही कार्रवाई काला काले किए किन किया किसी किये की कुछ कुल के केवल को कोई
कौन क्या क्यों खरीद खाता खाते खाना खुद खून खेत गई गए गया गये गलत गवाह गांव गाँव गाड़ी गाली घटना घर घायल घटनास्थल चल चला चली चले चाकू चार चालक चाहता चाहिए चोट चोरी छह छोटा छोड़ जगह जब जमीन जल्दी जहां
जहाँ जांच जाँच जाता जाती जाते जान जानकारी जाना जाने जारी जिला जिले जिस जिसका जिसकी जिसके जिसमें जिसे जैसे जो ज्यादा झगड़ा ठीक डर तक तथा तब तभी तरफ तलाश तहत तारीख तीन तुम तुरंत तो थाना थाने था थी थे
दर्ज दस दिए दिन दिनांक दिया दिये दी दुकान दूर दूसरा दूसरी दूसरे देकर देख देखकर देखा देखी देखे देता देना देने देर दो दोनों दोपहर दौरान द्वारा धमकी धारा नकद नगर नंबर नम्बर नहीं नाम नाबालिग निकट निकल निकला निरीक्षक
निवास निवासी नीचे ने नोट नौ पंच पंचनामा पंद्रह पकड़ पचास पता पति पत्नी पत्र पर परंतु परन्तु परिवार पहचान पहले पहुंचा पांच पाँच पानी पाया पास पिता पीछे पीड़ित पीड़िता पुत्र पुत्री पुलिस पूछ पूछताछ पूरा पूरी पैसा पैसे
प्रकरण प्रति प्रभारी प्रार्थी फिर फोन बच्चा बच्चे बजे बड़ा बड़ी बताया बताई बताये बंद बन्द बयान बरामद बस बहन बहुत बाजार बात बाद बाहर बिना बीच बीस बेटा बेटी बैंक बोला भाई भाग भारतीय भी भीतर मकान मगर मना मांग माँग
मामला मामले मारपीट मारा मारी मार्ग माल माता मिला मिली मिले मुझे मुझसे में मेरा मेरी मेरे मैं मैंने मोबाइल मोटरसाइकिल मौका मौके मौत यदि यह यहां यहाँ या ये रकम रखा रखी रखे रहता रहती रहते रहा रही रहे राज्य रात रास्ता
रास्ते रिपोर्ट रुपए रुपये रूपये रोक लगा लगी लगे लगभग लड़का लड़की लाख लिए लिखा लिया लिये ली लेकर लेने लोग लोगों वर्ष वह वहां वहाँ वाला वाली वाले वापस वाहन विरुद्ध वे व्यक्ति शक शराब शव शहर शाम शिकायत शुरू शोर संबंध
संख्या संहिता सकता सकते सच सड़क सत्र सदर सन सब सभी समय समाप्त सही साक्षी सात साथ सामने सामान साल सिर सील सुबह सूचना सेवा से सो सोना सौ स्थान स्थित हजार हत्या हम हमने हमला हमारा हमारे हर हस्ताक्षर हाजिर हाथ
हालत हिंसा ही हुआ हुई हुए हूं हूँ हेतु है हैं हो होकर होता होती होते होना होने`;

export const ORDINARY_WORDS: ReadonlySet<string> = new Set(`${ENGLISH} ${HINDI}`.normalize('NFC').split(/\s+/).filter(Boolean));
