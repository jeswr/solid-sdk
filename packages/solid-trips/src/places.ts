// AUTHORED-BY Claude Opus 5.6
/**
 * Which clock a booking's times are on. A small local table: major airports, and the countries
 * and cities whose zone is certain. Nothing is looked up over the network, and an unknown place
 * gives no answer rather than a guess.
 */
export interface Airport {
  code: string;
  /** The city people say they are flying to. */
  city: string;
  /** City and airport, for example "London Heathrow". */
  name: string;
  zone: string;
}
// "CODE City" or "CODE City|the rest of the airport's name".
const AIRPORTS: Record<string, string> = {
  "Europe/London":
    "LHR London|Heathrow,LGW London|Gatwick,STN London|Stansted,LTN London|Luton,LCY London|City,SEN London|Southend,MAN Manchester,BHX Birmingham,EDI Edinburgh,GLA Glasgow,BRS Bristol,NCL Newcastle,LPL Liverpool,LBA Leeds,EMA East Midlands,BFS Belfast,BHD Belfast|City,ABZ Aberdeen,INV Inverness,SOU Southampton,CWL Cardiff,EXT Exeter,NWI Norwich",
  "Europe/Dublin": "DUB Dublin,ORK Cork,SNN Shannon,NOC Knock",
  "Europe/Lisbon": "LIS Lisbon,OPO Porto,FAO Faro",
  "Atlantic/Madeira": "FNC Funchal",
  "Atlantic/Azores": "PDL Ponta Delgada",
  "Europe/Madrid":
    "MAD Madrid,BCN Barcelona,AGP Málaga,PMI Palma,ALC Alicante,VLC Valencia,SVQ Seville,BIO Bilbao,IBZ Ibiza,MAH Menorca,GRO Girona,SCQ Santiago de Compostela,GRX Granada",
  "Atlantic/Canary":
    "TFS Tenerife|South,TFN Tenerife|North,LPA Gran Canaria,ACE Lanzarote,FUE Fuerteventura",
  "Europe/Paris":
    "CDG Paris|Charles de Gaulle,ORY Paris|Orly,BVA Paris|Beauvais,NCE Nice,LYS Lyon,MRS Marseille,TLS Toulouse,BOD Bordeaux,NTE Nantes,BIQ Biarritz,MPL Montpellier,SXB Strasbourg,LIL Lille,GNB Grenoble",
  "Europe/Brussels": "BRU Brussels,CRL Brussels|Charleroi,ANR Antwerp",
  "Europe/Amsterdam": "AMS Amsterdam|Schiphol,EIN Eindhoven,RTM Rotterdam,GRQ Groningen",
  "Europe/Luxembourg": "LUX Luxembourg",
  "Europe/Berlin":
    "BER Berlin|Brandenburg,FRA Frankfurt,MUC Munich,DUS Düsseldorf,HAM Hamburg,CGN Cologne Bonn,STR Stuttgart,NUE Nuremberg,LEJ Leipzig,HAJ Hanover,BRE Bremen,DRS Dresden",
  "Europe/Zurich": "ZRH Zurich,GVA Geneva,BSL Basel",
  "Europe/Vienna": "VIE Vienna,SZG Salzburg,INN Innsbruck,GRZ Graz",
  "Europe/Rome":
    "FCO Rome|Fiumicino,CIA Rome|Ciampino,MXP Milan|Malpensa,LIN Milan|Linate,BGY Milan|Bergamo,VCE Venice,TSF Venice|Treviso,NAP Naples,BLQ Bologna,FLR Florence,PSA Pisa,TRN Turin,CTA Catania,PMO Palermo,BRI Bari,BDS Brindisi,OLB Olbia,CAG Cagliari,VRN Verona,GOA Genoa",
  "Europe/Malta": "MLA Malta",
  "Europe/Copenhagen": "CPH Copenhagen,BLL Billund,AAL Aalborg",
  "Europe/Oslo": "OSL Oslo,BGO Bergen,TRD Trondheim,SVG Stavanger,TOS Tromsø",
  "Europe/Stockholm": "ARN Stockholm|Arlanda,BMA Stockholm|Bromma,GOT Gothenburg,MMX Malmö",
  "Europe/Helsinki": "HEL Helsinki,RVN Rovaniemi,TMP Tampere",
  "Atlantic/Reykjavik": "KEF Reykjavik|Keflavik,RKV Reykjavik",
  "Europe/Tallinn": "TLL Tallinn",
  "Europe/Riga": "RIX Riga",
  "Europe/Vilnius": "VNO Vilnius,KUN Kaunas",
  "Europe/Warsaw":
    "WAW Warsaw|Chopin,WMI Warsaw|Modlin,KRK Kraków,GDN Gdańsk,WRO Wrocław,POZ Poznań,KTW Katowice",
  "Europe/Prague": "PRG Prague,BRQ Brno",
  "Europe/Bratislava": "BTS Bratislava",
  "Europe/Budapest": "BUD Budapest",
  "Europe/Bucharest": "OTP Bucharest,CLJ Cluj-Napoca",
  "Europe/Sofia": "SOF Sofia,VAR Varna,BOJ Burgas",
  "Europe/Athens":
    "ATH Athens,SKG Thessaloniki,HER Heraklion,CHQ Chania,RHO Rhodes,CFU Corfu,JTR Santorini,JMK Mykonos,KGS Kos,ZTH Zakynthos,EFL Kefalonia",
  "Europe/Zagreb": "ZAG Zagreb,SPU Split,DBV Dubrovnik,ZAD Zadar,PUY Pula",
  "Europe/Ljubljana": "LJU Ljubljana",
  "Europe/Belgrade": "BEG Belgrade",
  "Europe/Sarajevo": "SJJ Sarajevo",
  "Europe/Podgorica": "TGD Podgorica,TIV Tivat",
  "Europe/Tirane": "TIA Tirana",
  "Europe/Skopje": "SKP Skopje",
  "Asia/Nicosia": "LCA Larnaca,PFO Paphos",
  "Europe/Istanbul":
    "IST Istanbul,SAW Istanbul|Sabiha Gökçen,AYT Antalya,ADB Izmir,DLM Dalaman,BJV Bodrum,ESB Ankara",
  "Europe/Gibraltar": "GIB Gibraltar",
  "Asia/Tbilisi": "TBS Tbilisi",
  "Asia/Yerevan": "EVN Yerevan",
  "Asia/Baku": "GYD Baku",
  "Africa/Casablanca": "CMN Casablanca,RAK Marrakesh,FEZ Fes,AGA Agadir,TNG Tangier",
  "Africa/Tunis": "TUN Tunis",
  "Africa/Algiers": "ALG Algiers",
  "Africa/Cairo": "CAI Cairo,HRG Hurghada,SSH Sharm El Sheikh,LXR Luxor",
  "Africa/Lagos": "LOS Lagos,ABV Abuja",
  "Africa/Accra": "ACC Accra",
  "Africa/Dakar": "DSS Dakar",
  "Africa/Nairobi": "NBO Nairobi,MBA Mombasa",
  "Africa/Addis_Ababa": "ADD Addis Ababa",
  "Africa/Dar_es_Salaam": "DAR Dar es Salaam,JRO Kilimanjaro,ZNZ Zanzibar",
  "Africa/Kampala": "EBB Entebbe",
  "Africa/Kigali": "KGL Kigali",
  "Africa/Johannesburg": "JNB Johannesburg,CPT Cape Town,DUR Durban",
  "Africa/Windhoek": "WDH Windhoek",
  "Africa/Harare": "HRE Harare,VFA Victoria Falls",
  "Indian/Mauritius": "MRU Mauritius",
  "Indian/Mahe": "SEZ Seychelles",
  "Asia/Jerusalem": "TLV Tel Aviv",
  "Asia/Amman": "AMM Amman",
  "Asia/Beirut": "BEY Beirut",
  "Asia/Dubai": "DXB Dubai,DWC Dubai|World Central,AUH Abu Dhabi,SHJ Sharjah,MCT Muscat",
  "Asia/Qatar": "DOH Doha",
  "Asia/Bahrain": "BAH Bahrain",
  "Asia/Kuwait": "KWI Kuwait",
  "Asia/Riyadh": "RUH Riyadh,JED Jeddah,DMM Dammam",
  "Asia/Karachi": "KHI Karachi,LHE Lahore,ISB Islamabad",
  "Asia/Kolkata":
    "DEL Delhi,BOM Mumbai,BLR Bengaluru,MAA Chennai,HYD Hyderabad,CCU Kolkata,GOI Goa,COK Kochi,AMD Ahmedabad,JAI Jaipur",
  "Asia/Colombo": "CMB Colombo",
  "Indian/Maldives": "MLE Malé",
  "Asia/Kathmandu": "KTM Kathmandu",
  "Asia/Dhaka": "DAC Dhaka",
  "Asia/Bangkok":
    "BKK Bangkok|Suvarnabhumi,DMK Bangkok|Don Mueang,HKT Phuket,CNX Chiang Mai,USM Koh Samui,KBV Krabi",
  "Asia/Ho_Chi_Minh": "SGN Ho Chi Minh City,HAN Hanoi,DAD Da Nang",
  "Asia/Phnom_Penh": "PNH Phnom Penh",
  "Asia/Vientiane": "VTE Vientiane,LPQ Luang Prabang",
  "Asia/Kuala_Lumpur": "KUL Kuala Lumpur,PEN Penang,LGK Langkawi",
  "Asia/Singapore": "SIN Singapore",
  "Asia/Jakarta": "CGK Jakarta,YIA Yogyakarta",
  "Asia/Makassar": "DPS Bali",
  "Asia/Manila": "MNL Manila,CEB Cebu",
  "Asia/Hong_Kong": "HKG Hong Kong",
  "Asia/Macau": "MFM Macau",
  "Asia/Taipei": "TPE Taipei",
  "Asia/Shanghai":
    "PEK Beijing|Capital,PKX Beijing|Daxing,PVG Shanghai|Pudong,SHA Shanghai|Hongqiao,CAN Guangzhou,SZX Shenzhen,CTU Chengdu,XIY Xi'an,HGH Hangzhou",
  "Asia/Seoul": "ICN Seoul|Incheon,GMP Seoul|Gimpo,PUS Busan,CJU Jeju",
  "Asia/Tokyo":
    "HND Tokyo|Haneda,NRT Tokyo|Narita,KIX Osaka|Kansai,ITM Osaka|Itami,CTS Sapporo,FUK Fukuoka,NGO Nagoya,OKA Okinawa,HIJ Hiroshima",
  "Australia/Sydney": "SYD Sydney,CBR Canberra",
  "Australia/Melbourne": "MEL Melbourne,AVV Melbourne|Avalon",
  "Australia/Brisbane": "BNE Brisbane,OOL Gold Coast,CNS Cairns",
  "Australia/Adelaide": "ADL Adelaide",
  "Australia/Perth": "PER Perth",
  "Australia/Darwin": "DRW Darwin",
  "Australia/Hobart": "HBA Hobart",
  "Pacific/Auckland": "AKL Auckland,WLG Wellington,CHC Christchurch,ZQN Queenstown",
  "Pacific/Fiji": "NAN Nadi",
  "Pacific/Tahiti": "PPT Tahiti",
  "Pacific/Honolulu": "HNL Honolulu,OGG Maui,KOA Kona,LIH Kauai",
  "America/Anchorage": "ANC Anchorage",
  "America/Los_Angeles":
    "LAX Los Angeles,SFO San Francisco,SAN San Diego,SJC San José,OAK Oakland,SEA Seattle,PDX Portland,LAS Las Vegas,SMF Sacramento,BUR Burbank,SNA Orange County,PSP Palm Springs",
  "America/Phoenix": "PHX Phoenix",
  "America/Denver": "DEN Denver,SLC Salt Lake City,ABQ Albuquerque,JAC Jackson Hole,ASE Aspen",
  "America/Chicago":
    "ORD Chicago|O'Hare,MDW Chicago|Midway,DFW Dallas|Fort Worth,DAL Dallas|Love Field,IAH Houston|Intercontinental,HOU Houston|Hobby,AUS Austin,SAT San Antonio,MSP Minneapolis,MSY New Orleans,BNA Nashville,STL St Louis,MCI Kansas City,MEM Memphis,MKE Milwaukee",
  "America/New_York":
    "JFK New York|JFK,LGA New York|LaGuardia,EWR New York|Newark,BOS Boston,PHL Philadelphia,IAD Washington|Dulles,DCA Washington|National,BWI Baltimore,ATL Atlanta,MIA Miami,FLL Fort Lauderdale,MCO Orlando,TPA Tampa,CLT Charlotte,RDU Raleigh,CLE Cleveland,PIT Pittsburgh,CVG Cincinnati,RSW Fort Myers,CHS Charleston,SAV Savannah,BUF Buffalo",
  "America/Detroit": "DTW Detroit",
  "America/Indiana/Indianapolis": "IND Indianapolis",
  "America/Puerto_Rico": "SJU San Juan",
  "America/Toronto":
    "YYZ Toronto|Pearson,YTZ Toronto|Billy Bishop,YOW Ottawa,YUL Montréal,YQB Québec City",
  "America/Halifax": "YHZ Halifax",
  "America/St_Johns": "YYT St John's",
  "America/Winnipeg": "YWG Winnipeg",
  "America/Edmonton": "YYC Calgary,YEG Edmonton",
  "America/Vancouver": "YVR Vancouver,YYJ Victoria",
  "America/Mexico_City": "MEX Mexico City,GDL Guadalajara",
  "America/Cancun": "CUN Cancún",
  "America/Havana": "HAV Havana",
  "America/Jamaica": "MBJ Montego Bay,KIN Kingston",
  "America/Nassau": "NAS Nassau",
  "America/Barbados": "BGI Barbados",
  "America/Santo_Domingo": "PUJ Punta Cana,SDQ Santo Domingo",
  "America/Costa_Rica": "SJO San José|Juan Santamaría,LIR Liberia",
  "America/Panama": "PTY Panama City",
  "America/Bogota": "BOG Bogotá,MDE Medellín,CTG Cartagena",
  "America/Guayaquil": "UIO Quito,GYE Guayaquil",
  "America/Lima": "LIM Lima,CUZ Cusco",
  "America/La_Paz": "LPB La Paz",
  "America/Sao_Paulo":
    "GRU São Paulo|Guarulhos,CGH São Paulo|Congonhas,GIG Rio de Janeiro|Galeão,SDU Rio de Janeiro|Santos Dumont,BSB Brasília",
  "America/Argentina/Buenos_Aires": "EZE Buenos Aires|Ezeiza,AEP Buenos Aires|Aeroparque",
  "America/Montevideo": "MVD Montevideo",
  "America/Santiago": "SCL Santiago",
};
// Countries with one zone, and well-known places without an airport of the same name.
const PLACES: Record<string, string> = {
  "Europe/London":
    "United Kingdom,England,Scotland,Wales,Northern Ireland,York,Bath,Oxford,Cambridge,Brighton,Sheffield,Nottingham,Cornwall,Lake District,Bournemouth,Canterbury,Durham,Penzance,Swansea",
  "Europe/Dublin": "Ireland,Galway,Killarney,Limerick",
  "Europe/Lisbon": "Sintra,Cascais,Algarve,Coimbra,Lagos Portugal",
  "Europe/Madrid": "Mallorca,Majorca,San Sebastián,Córdoba Spain,Zaragoza,Costa Brava",
  "Europe/Paris": "Avignon,Annecy,Cannes,Chamonix,Reims,Dijon,Rennes,Versailles",
  "Europe/Brussels": "Belgium,Ghent,Gent,Bruges,Brugge,Antwerpen,Leuven,Liège",
  "Europe/Amsterdam": "Netherlands,The Hague,Utrecht,Haarlem,Delft,Leiden,Maastricht",
  "Europe/Berlin": "Germany,Köln,Bonn,Heidelberg,Freiburg,München,Potsdam",
  "Europe/Zurich": "Switzerland,Zürich,Bern,Lucerne,Interlaken,Lausanne,Zermatt",
  "Europe/Vienna": "Austria,Wien,Hallstatt",
  "Europe/Rome":
    "Italy,Roma,Milano,Venezia,Firenze,Napoli,Siena,Lake Como,Lake Garda,Sicily,Sardinia,Cinque Terre,Amalfi,Sorrento",
  "Europe/Copenhagen": "Denmark,Aarhus,Odense",
  "Europe/Oslo": "Norway,Lofoten",
  "Europe/Stockholm": "Sweden,Uppsala",
  "Europe/Helsinki": "Finland,Lapland",
  "Atlantic/Reykjavik": "Iceland",
  "Europe/Tallinn": "Estonia",
  "Europe/Riga": "Latvia",
  "Europe/Vilnius": "Lithuania",
  "Europe/Warsaw": "Poland,Zakopane",
  "Europe/Prague": "Czechia,Czech Republic,Praha",
  "Europe/Bratislava": "Slovakia",
  "Europe/Budapest": "Hungary",
  "Europe/Bucharest": "Romania",
  "Europe/Sofia": "Bulgaria",
  "Europe/Athens": "Greece,Crete",
  "Europe/Zagreb": "Croatia,Hvar",
  "Europe/Ljubljana": "Slovenia,Lake Bled",
  "Europe/Istanbul": "Turkey,Türkiye,Cappadocia",
  "Africa/Casablanca": "Morocco,Marrakech,Essaouira",
  "Africa/Cairo": "Egypt",
  "Africa/Nairobi": "Kenya",
  "Africa/Johannesburg": "South Africa",
  "Asia/Dubai": "United Arab Emirates,Oman",
  "Asia/Kolkata": "India,Agra,Bangalore,Kerala",
  "Asia/Colombo": "Sri Lanka,Kandy",
  "Asia/Kathmandu": "Nepal,Pokhara",
  "Asia/Bangkok": "Thailand",
  "Asia/Ho_Chi_Minh": "Vietnam,Hoi An",
  "Asia/Kuala_Lumpur": "Malaysia",
  "Asia/Taipei": "Taiwan",
  "Asia/Seoul": "South Korea",
  "Asia/Tokyo": "Japan,Kyoto,Nara,Osaka,Hakone,Nikko",
  "Pacific/Auckland": "New Zealand,Rotorua",
  "America/Vancouver": "Whistler",
  "America/Edmonton": "Banff,Jasper",
};
/** Case and accents never matter: "Malaga" finds "Málaga". */
const plain = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const byCode = new Map<string, Airport>();
const byPlace = new Map<string, string>();
/** Built on first use: opening Trips does not need it until there is a booking to show. */
function tables() {
  if (byCode.size) return;
  for (const [zone, list] of Object.entries(AIRPORTS))
    for (const entry of list.split(",")) {
      const [city = "", rest] = entry.slice(4).split("|");
      const code = entry.slice(0, 3);
      byCode.set(code, { code, city, name: rest ? `${city} ${rest}` : city, zone });
      if (!byPlace.has(plain(city))) byPlace.set(plain(city), zone);
    }
  for (const [zone, list] of Object.entries(PLACES))
    for (const place of list.split(",")) byPlace.set(plain(place), zone);
}
/** A major airport by its three-letter code, in any case. */
export function airport(code: string | undefined): Airport | undefined {
  tables();
  return byCode.get(code?.trim().toUpperCase() ?? "");
}
/** Every airport in the local table, by city, for suggestions in a form. */
export function airports(): Airport[] {
  tables();
  return [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name));
}
/**
 * A known place named in free text, and its zone ("12 Example Square, Lisbon"). The last name that
 * matches wins, because an address goes from the street to the country, and a longer name wins over
 * a shorter one inside it.
 */
export function placeIn(text: string | undefined): { name: string; zone: string } | undefined {
  if (!text) return undefined;
  tables();
  const words =
    text
      .slice(0, 500)
      .normalize("NFC")
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  for (let end = words.length; end > 0; end--)
    for (let start = Math.max(0, end - 4); start < end; start++) {
      const name = words.slice(start, end).join(" ");
      const zone = byPlace.get(plain(name));
      if (zone) return { name, zone };
    }
  return undefined;
}
/** The time zone of a place named in free text. */
export function zoneOfPlace(text: string | undefined): string | undefined {
  return placeIn(text)?.zone;
}
const WALL = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?/;
const formats = new Map<string, Intl.DateTimeFormat>();
function parts(instant: number, zone: string) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formats.set(zone, format);
  }
  const values: Record<string, string> = {};
  for (const { type, value } of format.formatToParts(instant)) values[type] = value;
  return `${values.year?.padStart(4, "0")}-${values.month}-${values.day}T${values.hour}:${values.minute}:${values.second}`;
}
const spell = (minutes: number) => {
  const size = Math.abs(minutes);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${minutes < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
};
export function isTimeZone(zone: string | undefined): zone is string {
  if (!zone) return false;
  try {
    parts(0, zone);
    return true;
  } catch {
    return false;
  }
}
/**
 * A wall-clock time in a zone, as the ISO time with the offset that zone has on that day:
 * `zonedTime("2027-07-01T09:30", "Europe/Lisbon")` is `2027-07-01T09:30:00+01:00`. A time that
 * happens twice as clocks go back is its first occurrence; one that clocks skip going forward
 * keeps the offset from before the change.
 */
export function zonedTime(local: string, zone: string): string {
  const match = WALL.exec(local);
  if (!match) throw new TypeError("Use a date and a time");
  const wall = `${match[1]}T${match[2]}:${match[3] ?? "00"}`;
  const utc = Date.parse(`${wall}Z`);
  if (!Number.isFinite(utc)) throw new TypeError("Use a date and a time");
  const offsetAt = (instant: number) =>
    Math.round((Date.parse(`${parts(instant, zone)}Z`) - instant) / 60_000);
  const before = offsetAt(utc - 86_400_000);
  const offsets = [before, offsetAt(utc + 86_400_000)];
  const offset = offsets.find((minutes) => offsetAt(utc - minutes * 60_000) === minutes) ?? before;
  return wall + spell(offset);
}
/** The wall clock in `zone` at the instant an ISO time with an offset names, offset included. */
export function atZone(value: string, zone: string): string {
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) throw new TypeError("Use a date and a time");
  const wall = parts(instant, zone);
  return wall + spell(Math.round((Date.parse(`${wall}Z`) - instant) / 60_000));
}
