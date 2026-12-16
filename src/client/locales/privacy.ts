import type { LanguageCode } from "../i18n/translate";

/** Change this date whenever the text below changes. */
export const PRIVACY_LAST_UPDATED = "2026-12-16";

export interface LegalSection {
  id: string;
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDocument {
  title: string;
  intro: string;
  updatedLabel: string;
  contentsLabel: string;
  /** Shown when OPERATOR_NAME or OPERATOR_EMAIL is not configured on the server. */
  operatorMissing: string;
  sections: LegalSection[];
}

/**
 * Placeholders: {operatorName}, {operatorEmail}, {seederDays}, {ownerDays}, {reportDays}.
 * Keep the text in line with what the code really does (see src/server and src/client/lib).
 * The ids "rules", "report" and "peers" are link targets (footer, upload and watch pages).
 */
export const PRIVACY_DOCUMENTS: Record<LanguageCode, LegalDocument> = {
  lt: {
    title: "Privatumo pranešimas ir naudojimosi taisyklės",
    intro:
      "Šiame puslapyje paaiškiname, kokius duomenis tvarko ši P2P video dalinimosi paslauga, kodėl ir kiek laiko, kokias teises turite pagal BDAR, ir kokių taisyklių reikia laikytis naudojantis paslauga.",
    updatedLabel: "Atnaujinta",
    contentsLabel: "Turinys",
    operatorMissing:
      "(nenurodyta – administratorius turi nustatyti OPERATOR_NAME ir OPERATOR_EMAIL)",
    sections: [
      {
        id: "controller",
        title: "1. Duomenų valdytojas",
        paragraphs: [
          "Duomenų valdytojas: {operatorName}.",
          "Kontaktai visais privatumo, turinio ir paslaugos klausimais: {operatorEmail}. Šis adresas taip pat yra kontaktinis punktas pagal Skaitmeninių paslaugų aktą (ES) 2022/2065 (11 ir 12 str.). Rašyti galite lietuvių arba anglų kalba.",
        ],
      },
      {
        id: "how-it-works",
        title: "2. Kaip veikia paslauga",
        paragraphs: [
          "Video failai nėra keliami į serverį. Jie keliauja tiesiai tarp naršyklių per WebRTC (P2P). Serveris saugo tik video aprašą (metaduomenis) ir padeda naršyklėms surasti viena kitą.",
          "Paskyrų nėra. Mes nežinome jūsų vardo, el. pašto ar kitų tapatybės duomenų, nebent juos patys pateikiate pranešime apie turinį.",
        ],
      },
      {
        id: "data",
        title: "3. Kokius duomenis tvarkome",
        items: [
          "Video aprašas viešiems ir „tik su nuoroda“ video: pavadinimas, aprašymas, failo vardas ir tipas, trukmė, raiška, dydis, gabalų išdėstymas, failo kontrolinis kodas, kiekvieno gabalo SHA-256 kodas, animuota miniatiūra (sprite.webp) ir vienas viršelio kadras nuorodų peržiūrai.",
          "Šifruotiems video serveris saugo tik užšifruotą aprašą, druską (salt), IV, šifruotų gabalų kontrolinius kodus ir kambario prieigos rakto maišos (hash) reikšmę. Pavadinimo, miniatiūros ir turinio serveris nemato.",
          "Savininko žetono SHA-256 maiša (pats žetonas lieka tik jūsų naršyklėje) ir laiko žymos: kada video sukurtas, kada paskutinį kartą kas nors jį dalino, kada paskutinį kartą buvo aktyvus savininkas.",
          "IP adresas – žr. 4 skyrių.",
          "Pranešimai apie turinį: video ID, priežastis, jūsų paaiškinimas ir, jei nurodote, el. pašto adresas. Prie pranešimo IP adreso nesaugome.",
          "Administratoriaus sprendimas pašalinti video: video ID, pavadinimas, priežasties kategorija, pranešimas lankytojams ir data. Asmens duomenų jame nėra.",
          "P2P pokalbio žinutės keliauja tik tarp naršyklių ir serveryje nesaugomos. Šifruotų video žinutės yra užšifruotos.",
          "Prieš paskelbiant viešą video, jūsų naršyklė patikrina miniatiūras automatiniu modeliu, ar jose nėra tik suaugusiems skirto turinio. Modelis atsisiunčiamas iš mūsų serverio ir veikia tik jūsų naršyklėje. Miniatiūros niekur kitur nesiunčiamos, o patikros rezultato nesaugome.",
        ],
      },
      {
        id: "ip",
        title: "4. IP adresas: kur jis keliauja",
        paragraphs: ["Jūsų IP adresas tvarkomas trimis atskirais kanalais:"],
        items: [
          "Serverio atmintis. Programa naudoja IP adresą tik laikinai: užklausų dažnio ir prisijungimų skaičiaus ribojimui, WebSocket ryšiui palaikyti ir unikaliems dalintojams skaičiuoti. Programa IP adreso nerašo į diską ar duomenų bazę: jis laikomas tik atmintyje, ne ilgiau kaip 1 val. dažnio ribojimui, kitaip – kol esate prisijungę. Atvirkštinis tarpinis serveris (reverse proxy), per kurį eina visos užklausos, rašo techninį žurnalą: IP adresą, laiką ir užklaustą adresą (pvz., video nuorodą). Šis žurnalas naudojamas tik saugumui – tame pačiame serveryje veikianti įsibrovimų aptikimo sistema pagal jį atpažįsta atakas ir laikinai blokuoja užpuolikų IP adresus. Žurnalas automatiškai ištrinamas ne rečiau kaip kartą per parą.",
          "WebRTC signalizavimas ir P2P ryšys. Kai prisijungiate prie video, serveris perduoda jūsų naršyklės ryšio duomenis (įskaitant IP adresą) kitiems to paties video dalyviams realiuoju laiku, kad naršyklės galėtų susijungti tiesiogiai. Prieš tai paprašome jūsų sutikimo (žr. 5 skyrių). Serveris šių duomenų nesaugo.",
          "Išoriniai tiekėjai: STUN serveriai (Google, Cloudflare), relay (TURN) serveris, jei jis naudojamas, ir prieglobos paslaugos teikėjas (žr. 6 skyrių).",
        ],
      },
      {
        id: "peers",
        title: "5. Ką mato kiti dalyviai",
        paragraphs: [
          "Prieš prisijungdama prie video P2P tinklo, naršyklė paklausia jūsų sutikimo. Jūsų pasirinkimą įsimename šioje naršyklėje. Kai žiūrite arba dalinate video, jūsų naršyklė jungiasi tiesiogiai su kitomis to paties video naršyklėmis. Todėl kiti to video dalyviai mato jūsų viešą IP adresą, o kai kuriuose tinkluose – ir vietinį IP adresą. Tai neišvengiama P2P ryšio savybė.",
          "Žiūrėdami video, jūs taip pat dalinatės jau gautais jo gabalais su kitais žiūrovais. Kai atsisiunčiate visą video, jūsų naršyklė gali toliau jį dalinti, net jei išeinate iš video puslapio ar vėliau vėl atidarote svetainę, kol naršyklė atidaryta; tam šioje naršyklėje (IndexedDB ir OPFS) saugomi video gabalai ir jo aprašas. Tai galite išjungti jungikliu „Dalintis su kitais“ video puslapyje, o išsaugotą kopiją pašalinti per „Mano seedai“.",
          "Šifruoto video kambarį gali matyti tik tie, kurie turi raktą: serveris įleidžia tik naršykles, pateikusias iš rakto gautą prieigos žetoną. Vis dėlto kiekvienas rakto turėtojas mato kitų dalyvių IP adresus.",
          "Jei video puslapyje matote režimą „Slėpti mano IP“ ir jį įjungiate, visas srautas eina per relay (TURN) serverį, o kiti dalyviai mato tik jo adresą.",
        ],
      },
      {
        id: "third-parties",
        title: "6. Gavėjai ir trečiosios šalys",
        items: [
          "Prieglobos paslaugos teikėjas, kurio serveryje veikia paslauga.",
          "STUN serveriai (Google LLC – stun.l.google.com, Cloudflare, Inc. – stun.cloudflare.com). Naršyklė jiems siunčia užklausą, kad sužinotų savo viešą adresą, todėl jie gauna jūsų IP adresą. Šios bendrovės gali tvarkyti duomenis už EEE ribų (JAV) pagal ES ir JAV duomenų privatumo sistemą.",
          "Relay (TURN) serveris, jei jis įjungtas. Per jį einantis srautas yra užšifruotas (DTLS).",
          "Kiti P2P dalyviai (žr. 5 skyrių).",
          "Kompetentingos institucijos – tik kai to reikalauja įstatymas, pavyzdžiui, gavus pranešimą apie vaikų seksualinio išnaudojimo medžiagą arba grėsmę žmogaus gyvybei ar saugumui (žr. 13 skyrių).",
          "Šriftai ir miniatiūrų tikrinimo modelis pateikiami iš mūsų pačių serverio. Nenaudojame Google Fonts, analitikos, reklamos ar socialinių tinklų įskiepių.",
        ],
      },
      {
        id: "browser-storage",
        title: "7. Duomenys jūsų naršyklėje",
        paragraphs: [
          "Slapukų nenaudojame. Naršyklės saugykla naudojama tik paslaugai veikti, todėl sutikimo jai nereikia (Elektroninių ryšių įstatymo 61 str., ePrivacy direktyvos 5 str. 3 d.):",
        ],
        items: [
          "localStorage: tema, kalba, pokalbio slapyvardis, ar matėte šį pranešimą, ar sutikote jungtis prie P2P tinklo, „Slėpti mano IP“ nustatymas.",
          "IndexedDB: jūsų įkeltų, atsisiųstų ir dalinamų video sąrašas, savininko žetonai ir šifruotų video raktai.",
          "OPFS (privati naršyklės failų sistema): atsisiųsti video gabalai ir jūsų dalinamų failų kopijos, kad dalinimas tęstųsi po perkrovimo.",
          "Cache Storage (Service Worker): svetainės failai, kad ji atsidarytų be interneto, paskutinis galerijos sąrašas, viešų ir šioje naršyklėje išsaugotų video aprašai, miniatiūros ir gabalų kontroliniai kodai.",
          "Service Worker: leidžia naršyklei rodyti video, kol jis siunčiamas iš kitų dalyvių.",
        ],
      },
      {
        id: "purposes",
        title: "8. Tikslai ir teisiniai pagrindai",
        items: [
          "Paslaugos teikimas (video skelbimas, paieška galerijoje, ryšio tarp naršyklių sudarymas) – BDAR 6 str. 1 d. b p.",
          "Saugumas, piktnaudžiavimo prevencija, užklausų dažnio ribojimas, techniniai žurnalai, miniatiūrų tikrinimas ir pranešimų apie turinį nagrinėjimas – teisėtas interesas, BDAR 6 str. 1 d. f p.",
          "Pranešimų apie neteisėtą turinį tvarkymas ir sprendimų pagrindimas pagal Skaitmeninių paslaugų aktą – teisinė prievolė, BDAR 6 str. 1 d. c p.",
        ],
      },
      {
        id: "retention",
        title: "9. Kiek laiko saugome",
        items: [
          "Video aprašas – kol savininkas jį ištrina, arba automatiškai: kai {seederDays} d. niekas video nedalina, arba kai savininkas {ownerDays} d. neaktyvus (savininko naršyklė praneša apie aktyvumą automatiškai, kai jis atidaro svetainę).",
          "Ištrinto video ID žymė (kad galėtume parodyti „video pašalintas“) – 365 d.",
          "Administratoriaus sprendimas pašalinti video (priežastis ir pranešimas lankytojams) – neribotai, kad atidarius nuorodą būtų matyti pašalinimo priežastis, o tas pats ID nebūtų panaudotas iš naujo.",
          "Pranešimai apie turinį – kol video ištrina savininkas ar jis ištrinamas automatiškai, bet ne ilgiau kaip {reportDays} d. Jei video pašalina administratorius, pranešimai lieka kaip sprendimo įrašas, bet ne ilgiau kaip {reportDays} d. nuo pateikimo.",
          "IP adresas serverio atmintyje – ne ilgiau kaip 1 val. (dažnio ribojimas) arba kol trunka prisijungimas. Atvirkštinio tarpinio serverio žurnale – iki 24 val.",
          "Duomenys jūsų naršyklėje – kol juos ištrinate („Mano seedai“, „Išvalyti OPFS talpyklą“ arba naršyklės duomenų valymas).",
        ],
      },
      {
        id: "rights",
        title: "10. Jūsų teisės",
        paragraphs: [
          "Turite teisę susipažinti su savo duomenimis, juos ištaisyti, ištrinti, apriboti jų tvarkymą, nesutikti su tvarkymu ir perkelti duomenis (BDAR 15–21 str.). Savo video galite ištrinti patys mygtuku „Pašalinti iš galerijos“.",
          "Paskyrų nėra, o IP adresų istorijos nekaupiame (žr. 4 skyrių). Todėl techniškai negalime nustatyti, kas lankėsi svetainėje praeityje, ir dažnai negalime susieti duomenų su jumis. Tokiu atveju BDAR 15–20 str. teisės taikomos tik tiek, kiek pateiksite papildomos informacijos, leidžiančios jus identifikuoti (BDAR 11 str.). Kreipdamiesi nurodykite video nuorodą ir, jei galite, įrodykite, kad esate savininkas.",
          "Kreiptis galite adresu {operatorEmail}. Atsakysime per 1 mėnesį.",
          "Taip pat turite teisę pateikti skundą Valstybinei duomenų apsaugos inspekcijai (L. Sapiegos g. 17, LT-10312 Vilnius, www.vdai.lrv.lt) arba savo šalies priežiūros institucijai.",
        ],
      },
      {
        id: "security",
        title: "11. Saugumas",
        paragraphs: [
          "Naudojame HTTPS, griežtą turinio saugumo politiką (CSP), kiekvieno video gabalo SHA-256 patikrą, AES-256-GCM šifravimą šifruotiems video, užklausų ribojimą ir įsibrovimų aptikimo sistemą. Savininko žetonai serveryje saugomi tik kaip maišos reikšmės. Jokia sistema nėra visiškai saugi, todėl saugokite savo slaptažodžius ir 1-click nuorodas.",
        ],
      },
      {
        id: "rules",
        title: "12. Naudojimosi taisyklės",
        paragraphs: [
          "Naudodamiesi paslauga sutinkate su šiomis taisyklėmis. Paslauga skirta asmenims nuo 14 metų. Prieš paskelbdami video, patvirtinate, kad jums yra ne mažiau kaip 14 metų, kad turite teisę dalintis turiniu ir kad sutinkate su šiomis taisyklėmis.",
        ],
        items: [
          "Dalinkitės tik tuo turiniu, kuriam turite teises arba leidimą.",
          "Draudžiama dalintis neteisėtu turiniu, ypač vaikų seksualinio išnaudojimo medžiaga (apie ją pranešame teisėsaugai), autorių teises pažeidžiančiu turiniu, smurtą, terorizmą ar neapykantą kurstančiu turiniu.",
          "Draudžiama skelbti bet kokį pornografinį ar kitą tik suaugusiems (N-18) skirtą turinį – nepriklausomai nuo to, ar video viešas, „tik su nuoroda“ ar šifruotas. Viešų video miniatiūros tikrinamos automatiškai, o tokį turinį pašaliname.",
          "Draudžiama skelbti kitų žmonių asmens duomenis ar intymius vaizdus be jų sutikimo.",
          "Draudžiama platinti kenkėjišką programinę įrangą, sukčiauti, siųsti šlamštą.",
          "Draudžiama trikdyti paslaugos veikimą, apeiti apsaugas (taip pat miniatiūrų tikrinimą), dirbtinai didinti dalintojų skaičių ar automatiškai rinkti duomenis.",
          "Administratorius gali bet kada pašalinti taisykles pažeidžiantį turinį. Pašalinto video nuorodoje rodoma pašalinimo priežastis.",
          "Už savo turinį ir šifruotų video slaptažodžių saugumą atsakote jūs. Šifruotų video turinio administratorius nemato.",
          "Paslauga teikiama „tokia, kokia yra“. Negarantuojame, kad video visada bus pasiekiamas: jis veikia tik tol, kol bent vienas dalyvis jį dalina.",
        ],
      },
      {
        id: "report",
        title: "13. Kaip pranešti apie neteisėtą turinį",
        paragraphs: [
          "Video puslapyje spauskite „Pranešti“ arba rašykite {operatorEmail}. Nurodykite video nuorodą, priežastį ir paaiškinimą, kodėl turinys, jūsų nuomone, yra neteisėtas. Pranešimo formoje turite patvirtinti, kad pateikta informacija yra tiksli ir pranešimą teikiate sąžiningai (Skaitmeninių paslaugų akto 16 str.). El. pašto adresas nebūtinas – jį naudosime tik tada, jei reikės patikslinti informaciją.",
          "Išsiuntus pranešimą, formoje iš karto parodomas gavimo patvirtinimas. Pranešimus nagrinėjame nedelsdami ir objektyviai. Jei video pašaliname, jo nuorodoje rodomas sprendimas: priežasties kategorija, paaiškinimas, data ir kur kreiptis, jei nesutinkate su sprendimu (Skaitmeninių paslaugų akto 17 str.). Pašalinto video ID nebegalima naudoti: serveris nebeleidžia prie jo jungtis ir neberodo jo miniatiūrų.",
          "Šifruotų video turinio nematome. Vis dėlto, gavę pagrįstą pranešimą su video nuoroda ar ID arba teisėsaugos nurodymą, pašaliname to video aprašą ir nutraukiame jo P2P ryšių tarpininkavimą.",
          "Jei pranešimas rodo vaikų seksualinio išnaudojimo medžiagą arba grėsmę žmogaus gyvybei ar saugumui, nedelsdami informuojame policiją (Skaitmeninių paslaugų akto 18 str.). Jei pavojus gresia dabar, skambinkite 112.",
        ],
      },
      {
        id: "changes",
        title: "14. Pakeitimai",
        paragraphs: [
          "Šį puslapį galime atnaujinti, kai keičiasi paslauga ar teisės aktai. Atnaujinimo data nurodyta puslapio viršuje.",
        ],
      },
    ],
  },
  en: {
    title: "Privacy notice and rules of use",
    intro:
      "This page explains what data this peer-to-peer video sharing service processes, why and for how long, what rights you have under the GDPR, and which rules apply when you use the service.",
    updatedLabel: "Last updated",
    contentsLabel: "Contents",
    operatorMissing:
      "(not set – the administrator must configure OPERATOR_NAME and OPERATOR_EMAIL)",
    sections: [
      {
        id: "controller",
        title: "1. Data controller",
        paragraphs: [
          "Data controller: {operatorName}.",
          "Contact for all privacy, content and service questions: {operatorEmail}. This address is also the point of contact under the Digital Services Act (EU) 2022/2065 (Articles 11 and 12). You can write in Lithuanian or English.",
        ],
      },
      {
        id: "how-it-works",
        title: "2. How the service works",
        paragraphs: [
          "Video files are never uploaded to the server. They travel directly between browsers over WebRTC (P2P). The server stores only a description of each video (metadata) and helps browsers find each other.",
          "There are no accounts. We do not know your name, e-mail address or other identity data, unless you give them to us in a content report.",
        ],
      },
      {
        id: "data",
        title: "3. What data we process",
        items: [
          "Video description for public and unlisted videos: title, description, file name and type, duration, resolution, size, piece layout, file fingerprint, a SHA-256 checksum of every piece, an animated thumbnail (sprite.webp), and one poster frame for link previews.",
          "For encrypted videos the server stores only the encrypted description, the salt, the IV, the checksums of the encrypted pieces and a hash of the room access token. The server cannot see the title, the thumbnail or the content.",
          "A SHA-256 hash of the owner token (the token itself stays in your browser) and timestamps: when the video was created, when somebody last seeded it, and when its owner was last active.",
          "IP address – see section 4.",
          "Content reports: the video ID, the reason, your explanation and, if you give it, an e-mail address. We do not store an IP address with a report.",
          "An administrator decision to remove a video: the video ID, its title, the reason category, the message for visitors and the date. It contains no personal data.",
          "P2P chat messages travel only between browsers and are not stored on the server. Chat messages of encrypted videos are encrypted.",
          "Before a public video is published, your browser checks its thumbnails with an automatic model for adult-only content. The model is downloaded from our server and runs only in your browser. The thumbnails are not sent anywhere else, and we do not store the result.",
        ],
      },
      {
        id: "ip",
        title: "4. IP address: where it goes",
        paragraphs: ["Your IP address is processed in three separate channels:"],
        items: [
          "Server memory. The application uses the IP address only for a short time: to limit request rates and connections, to keep the WebSocket connection, and to count distinct seeders. The application never writes the IP address to disk or to the database: it stays only in memory, at most 1 hour for rate limits, otherwise while you are connected. The reverse proxy that all requests go through writes a technical log: the IP address, the time and the requested address (for example a video link). This log is used only for security – an intrusion detection system on the same server uses it to detect attacks and to block the IP addresses of attackers for a limited time. The log is deleted automatically at least once a day.",
          "WebRTC signalling and the P2P connection. When you join a video, the server passes the connection data of your browser (including the IP address) in real time to the other peers of the same video, so that the browsers can connect directly. We ask for your consent first (see section 5). The server does not store this data.",
          "External providers: STUN servers (Google, Cloudflare), the relay (TURN) server if it is used, and the hosting provider (see section 6).",
        ],
      },
      {
        id: "peers",
        title: "5. What other peers can see",
        paragraphs: [
          "Before your browser joins the P2P network of a video, it asks for your consent. This browser remembers your choice. When you watch or seed a video, your browser connects directly to the other browsers of the same video. So the other peers of that video can see your public IP address, and on some networks also your local IP address. This is how P2P connections work.",
          "While you watch a video, you also share the pieces you already have with other viewers. Once you have downloaded the whole video, your browser keeps sharing it, even after you leave the video page and when you open the site again, for as long as the browser is open. For this, the browser stores the video pieces and its description (IndexedDB and OPFS). You can turn this off with the “Re-seed to swarm” switch on the video page, and delete the saved copy under “My Seeds”.",
          "Only key holders can enter the room of an encrypted video: the server admits only browsers that present an access token derived from the key. Every key holder can still see the IP addresses of the other peers.",
          "If the video page shows the “Hide my IP” option and you turn it on, all traffic goes through the relay (TURN) server, and other peers see only the relay address.",
        ],
      },
      {
        id: "third-parties",
        title: "6. Recipients and third parties",
        items: [
          "The hosting provider that runs the server.",
          "STUN servers (Google LLC – stun.l.google.com, Cloudflare, Inc. – stun.cloudflare.com). Your browser asks them for its public address, so they receive your IP address. These companies can process data outside the EEA (USA) under the EU–US Data Privacy Framework.",
          "The relay (TURN) server, if enabled. Traffic through it is encrypted (DTLS).",
          "Other P2P peers (see section 5).",
          "Competent authorities – only when the law requires it, for example after a report of child sexual abuse material or of a threat to someone's life or safety (see section 13).",
          "Fonts and the thumbnail check model are served from our own server. We use no Google Fonts, analytics, advertising or social media plug-ins.",
        ],
      },
      {
        id: "browser-storage",
        title: "7. Data in your browser",
        paragraphs: [
          "We use no cookies. Browser storage is used only to make the service work, so no consent is needed for it (Article 5(3) of the ePrivacy Directive):",
        ],
        items: [
          "localStorage: theme, language, chat nickname, whether you saw this notice, whether you agreed to join the P2P network, the “Hide my IP” setting.",
          "IndexedDB: the list of videos you uploaded, downloaded or seed, owner tokens and keys of encrypted videos.",
          "OPFS (the private file system of the browser): downloaded video pieces and copies of the files you seed, so seeding continues after a reload.",
          "Cache Storage (Service Worker): the files of the site, so it opens without internet, the last gallery list, and the descriptions, thumbnails and piece checksums of public videos and of videos saved in this browser.",
          "Service Worker: lets the browser play a video while it still arrives from other peers.",
        ],
      },
      {
        id: "purposes",
        title: "8. Purposes and legal bases",
        items: [
          "Providing the service (publishing videos, the gallery, connecting browsers) – Article 6(1)(b) GDPR.",
          "Security, abuse prevention, rate limiting, technical logs, the thumbnail check and handling content reports – legitimate interest, Article 6(1)(f) GDPR.",
          "Handling notices of illegal content and stating the reasons for decisions under the Digital Services Act – legal obligation, Article 6(1)(c) GDPR.",
        ],
      },
      {
        id: "retention",
        title: "9. How long we keep data",
        items: [
          "Video description – until the owner deletes it, or automatically: when nobody seeds the video for {seederDays} days, or when the owner is inactive for {ownerDays} days (the owner's browser reports activity automatically whenever the owner opens the site).",
          "Marker of a deleted video ID (so we can show “video removed”) – 365 days.",
          "An administrator decision to remove a video (reason and message for visitors) – without a time limit, so that the link shows why the video was removed and the same ID is never used again.",
          "Content reports – until the owner deletes the video or it is deleted automatically, but at most {reportDays} days. If the administrator removes the video, the reports stay as the record of the decision, but at most {reportDays} days after they were sent.",
          "IP address in server memory – at most 1 hour (rate limits) or while the connection lasts. In the reverse proxy log – up to 24 hours.",
          "Data in your browser – until you delete it (“My Seeds”, “Clear OPFS cache”, or clearing site data in the browser).",
        ],
      },
      {
        id: "rights",
        title: "10. Your rights",
        paragraphs: [
          "You have the right to access, rectify and erase your data, to restrict or object to processing, and to data portability (Articles 15–21 GDPR). You can delete your own video with the “Delete listing” button.",
          "There are no accounts, and we keep no history of IP addresses (see section 4). So we technically cannot tell who visited the site in the past, and we often cannot link data to you. In that case the rights in Articles 15–20 GDPR apply only as far as you give us additional information that identifies you (Article 11 GDPR). When you contact us, give the video link and, if you can, show that you are its owner.",
          "Contact us at {operatorEmail}. We answer within one month.",
          "You also have the right to lodge a complaint with the State Data Protection Inspectorate of Lithuania (L. Sapiegos g. 17, LT-10312 Vilnius, www.vdai.lrv.lt) or with the supervisory authority of your country.",
        ],
      },
      {
        id: "security",
        title: "11. Security",
        paragraphs: [
          "We use HTTPS, a strict Content Security Policy, a SHA-256 check of every video piece, AES-256-GCM encryption for encrypted videos, rate limits and an intrusion detection system. Owner tokens are stored on the server only as hashes. No system is fully secure, so keep your passwords and 1-click links safe.",
        ],
      },
      {
        id: "rules",
        title: "12. Rules of use",
        paragraphs: [
          "By using the service you accept these rules. The service is for people aged 14 or older. Before you publish a video, you confirm that you are at least 14 years old, that you have the right to share the content, and that you accept these rules.",
        ],
        items: [
          "Share only content that you own or have permission to share.",
          "Do not share illegal content, in particular child sexual abuse material (we report it to the police), content that infringes copyright, or content that incites violence, terrorism or hatred.",
          "Do not publish any pornographic or other adult-only (18+) content – no matter whether the video is public, unlisted or encrypted. Thumbnails of public videos are checked automatically, and we remove such content.",
          "Do not publish other people's personal data or intimate images without their consent.",
          "Do not spread malware, commit fraud or send spam.",
          "Do not disrupt the service, bypass its protections (including the thumbnail check), fake seeder counts or scrape data.",
          "The administrator can remove content that breaks these rules at any time. The link of a removed video shows the reason for the removal.",
          "You are responsible for your content and for keeping the passwords of encrypted videos safe. The administrator cannot see the content of encrypted videos.",
          "The service is provided “as is”. We do not guarantee that a video is always available: it works only while at least one peer seeds it.",
        ],
      },
      {
        id: "report",
        title: "13. How to report illegal content",
        paragraphs: [
          "Press “Report” on the video page or write to {operatorEmail}. Give the video link, the reason, and an explanation why you think the content is illegal. In the report form you must confirm that the information is accurate and that you submit the report in good faith (Article 16 of the Digital Services Act). An e-mail address is optional – we use it only if we need more details.",
          "After you send a report, the form confirms at once that we received it. We review reports without undue delay and objectively. If we remove the video, its link shows the decision: the reason category, an explanation, the date, and where to write if you disagree (Article 17 of the Digital Services Act). The ID of a removed video cannot be used again: the server no longer lets anybody join it and no longer serves its thumbnails.",
          "We cannot see the content of encrypted videos. Still, after a substantiated report with the video link or ID, or an order from the authorities, we remove the description of that video and stop relaying its P2P connections.",
          "If a report points to child sexual abuse material or a threat to someone's life or safety, we inform the police without delay (Article 18 of the Digital Services Act). If someone is in danger right now, call 112.",
        ],
      },
      {
        id: "changes",
        title: "14. Changes",
        paragraphs: [
          "We can update this page when the service or the law changes. The date of the last update is at the top of the page.",
        ],
      },
    ],
  },
};
