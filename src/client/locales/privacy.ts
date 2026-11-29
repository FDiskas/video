import type { LanguageCode } from "../i18n/translate";

/** Change this date whenever the text below changes. */
export const PRIVACY_LAST_UPDATED = "2026-11-29";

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
          "Kontaktai visais privatumo, turinio ir paslaugos klausimais: {operatorEmail}. Šis adresas taip pat yra kontaktinis punktas pagal Skaitmeninių paslaugų aktą (ES) 2022/2065. Rašyti galite lietuvių arba anglų kalba.",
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
          "Video aprašas viešiems ir „tik su nuoroda“ video: pavadinimas, aprašymas, failo vardas ir tipas, trukmė, raiška, dydis, gabalų išdėstymas, failo kontrolinis kodas, kiekvieno gabalo SHA-256 kodas, animuota miniatiūra ir vienas viršelio kadras nuorodų peržiūrai.",
          "Šifruotiems video serveris saugo tik užšifruotą aprašą, druską (salt), IV, šifruotų gabalų kontrolinius kodus ir kambario prieigos rakto maišos (hash) reikšmę. Pavadinimo, miniatiūros ir turinio serveris nemato.",
          "Savininko žetono SHA-256 maiša (pats žetonas lieka tik jūsų naršyklėje) ir laiko žymos: kada video sukurtas, kada paskutinį kartą kas nors jį dalino, kada paskutinį kartą buvo aktyvus savininkas.",
          "IP adresas. Serveris jį naudoja ryšiui palaikyti, užklausų dažnio ribojimui, prisijungimų skaičiaus ribojimui ir unikalių dalintojų skaičiavimui. IP adresas laikomas tik serverio atmintyje (ne ilgiau kaip 1 val. dažnio ribojimui, kitaip – kol esate prisijungę) ir nėra rašomas į duomenų bazę. Prieglobos ir atvirkštinio tarpinio serverio (reverse proxy) techniniuose žurnaluose IP adresas gali būti saugomas trumpą laiką saugumo tikslais.",
          "Pranešimai apie turinį: video ID, priežastis, jūsų paaiškinimas ir, jei nurodote, el. pašto adresas atsakymui. Prie pranešimo IP adreso nesaugome.",
          "P2P pokalbio žinutės keliauja tik tarp naršyklių ir serveryje nesaugomos. Šifruotų video žinutės yra užšifruotos.",
        ],
      },
      {
        id: "peers",
        title: "4. Ką mato kiti dalyviai",
        paragraphs: [
          "Kai žiūrite arba dalinate video, jūsų naršyklė jungiasi tiesiogiai su kitomis to paties video naršyklėmis. Todėl kiti to video dalyviai mato jūsų viešą IP adresą, o kai kuriuose tinkluose – ir vietinį IP adresą. Tai neišvengiama P2P ryšio savybė.",
          "Šifruoto video kambarį gali matyti tik tie, kurie turi raktą: serveris įleidžia tik naršykles, pateikusias iš rakto gautą prieigos žetoną. Vis dėlto kiekvienas rakto turėtojas mato kitų dalyvių IP adresus.",
          "Jei video puslapyje matote režimą „Slėpti mano IP“ ir jį įjungiate, visas srautas eina per relay (TURN) serverį, o kiti dalyviai mato tik jo adresą.",
        ],
      },
      {
        id: "third-parties",
        title: "5. Gavėjai ir trečiosios šalys",
        items: [
          "Prieglobos paslaugos teikėjas, kurio serveryje veikia paslauga.",
          "STUN serveriai (Google LLC – stun.l.google.com, Cloudflare, Inc. – stun.cloudflare.com). Naršyklė jiems siunčia užklausą, kad sužinotų savo viešą adresą, todėl jie gauna jūsų IP adresą. Šios bendrovės gali tvarkyti duomenis už EEE ribų (JAV) pagal ES ir JAV duomenų privatumo sistemą.",
          "Relay (TURN) serveris, jei jis įjungtas. Per jį einantis srautas yra užšifruotas (DTLS).",
          "Kiti P2P dalyviai (žr. 4 skyrių).",
          "Kompetentingos institucijos – tik kai to reikalauja įstatymas, pavyzdžiui, gavus pranešimą apie vaikų seksualinio išnaudojimo medžiagą.",
          "Šriftai pateikiami iš mūsų pačių serverio. Nenaudojame Google Fonts, analitikos, reklamos ar socialinių tinklų įskiepių.",
        ],
      },
      {
        id: "browser-storage",
        title: "6. Duomenys jūsų naršyklėje",
        paragraphs: [
          "Slapukų nenaudojame. Naršyklės saugykla naudojama tik paslaugai veikti, todėl sutikimo jai nereikia (Elektroninių ryšių įstatymo 61 str., ePrivacy direktyvos 5 str. 3 d.):",
        ],
        items: [
          "localStorage: tema, kalba, pokalbio slapyvardis, ar matėte šį pranešimą, „Slėpti mano IP“ nustatymas.",
          "IndexedDB: jūsų įkeltų ir dalinamų video sąrašas, savininko žetonai ir šifruotų video raktai.",
          "OPFS (privati naršyklės failų sistema): atsisiųsti video gabalai ir jūsų dalinamų failų kopijos, kad dalinimas tęstųsi po perkrovimo.",
          "Service Worker: leidžia naršyklei rodyti video, kol jis siunčiamas iš kitų dalyvių.",
        ],
      },
      {
        id: "purposes",
        title: "7. Tikslai ir teisiniai pagrindai",
        items: [
          "Paslaugos teikimas (video skelbimas, paieška galerijoje, ryšio tarp naršyklių sudarymas) – BDAR 6 str. 1 d. b p.",
          "Saugumas, piktnaudžiavimo prevencija, užklausų dažnio ribojimas ir pranešimų apie turinį nagrinėjimas – teisėtas interesas, BDAR 6 str. 1 d. f p.",
          "Pranešimų apie neteisėtą turinį tvarkymas pagal Skaitmeninių paslaugų aktą – teisinė prievolė, BDAR 6 str. 1 d. c p.",
        ],
      },
      {
        id: "retention",
        title: "8. Kiek laiko saugome",
        items: [
          "Video aprašas – kol savininkas jį ištrina, arba automatiškai: kai {seederDays} d. niekas video nedalina, arba kai savininkas {ownerDays} d. neaktyvus (savininko naršyklė praneša apie aktyvumą automatiškai, kai jis atidaro svetainę).",
          "Ištrinto video ID žymė (kad galėtume parodyti „video pašalintas“) – 365 d.",
          "Pranešimai apie turinį – {reportDays} d.",
          "IP adresas serverio atmintyje – ne ilgiau kaip 1 val. (dažnio ribojimas) arba kol trunka prisijungimas.",
          "Duomenys jūsų naršyklėje – kol juos ištrinate („Mano seedai“, „Išvalyti OPFS talpyklą“ arba naršyklės duomenų valymas).",
        ],
      },
      {
        id: "rights",
        title: "9. Jūsų teisės",
        paragraphs: [
          "Turite teisę susipažinti su savo duomenimis, juos ištaisyti, ištrinti, apriboti jų tvarkymą, nesutikti su tvarkymu ir perkelti duomenis (BDAR 15–21 str.). Savo video galite ištrinti patys mygtuku „Pašalinti iš galerijos“.",
          "Kadangi paskyrų nėra, dažnai negalime nustatyti, kurie duomenys susiję su jumis (BDAR 11 str.). Kreipdamiesi nurodykite video nuorodą ir, jei galite, įrodykite, kad esate savininkas.",
          "Kreiptis galite adresu {operatorEmail}. Atsakysime per 1 mėnesį.",
          "Taip pat turite teisę pateikti skundą Valstybinei duomenų apsaugos inspekcijai (L. Sapiegos g. 17, LT-10312 Vilnius, www.vdai.lrv.lt) arba savo šalies priežiūros institucijai.",
        ],
      },
      {
        id: "security",
        title: "10. Saugumas",
        paragraphs: [
          "Naudojame HTTPS, griežtą turinio saugumo politiką (CSP), kiekvieno video gabalo SHA-256 patikrą, AES-256-GCM šifravimą šifruotiems video ir užklausų ribojimą. Savininko žetonai serveryje saugomi tik kaip maišos reikšmės. Jokia sistema nėra visiškai saugi, todėl saugokite savo slaptažodžius ir 1-click nuorodas.",
        ],
      },
      {
        id: "rules",
        title: "11. Naudojimosi taisyklės",
        paragraphs: [
          "Naudodamiesi paslauga sutinkate su šiomis taisyklėmis. Paslauga skirta asmenims nuo 14 metų.",
        ],
        items: [
          "Dalinkitės tik tuo turiniu, kuriam turite teises arba leidimą.",
          "Draudžiama dalintis neteisėtu turiniu, ypač vaikų seksualinio išnaudojimo medžiaga (apie ją pranešame teisėsaugai), autorių teises pažeidžiančiu turiniu, smurtą, terorizmą ar neapykantą kurstančiu turiniu.",
          "Draudžiama skelbti kitų žmonių asmens duomenis ar intymius vaizdus be jų sutikimo.",
          "Draudžiama platinti kenkėjišką programinę įrangą, sukčiauti, siųsti šlamštą.",
          "Draudžiama trikdyti paslaugos veikimą, apeiti apsaugas, dirbtinai didinti dalintojų skaičių ar automatiškai rinkti duomenis.",
          "Administratorius gali bet kada be įspėjimo pašalinti taisykles pažeidžiantį turinį.",
          "Už savo turinį ir šifruotų video slaptažodžių saugumą atsakote jūs. Šifruotų video turinio administratorius nemato.",
          "Paslauga teikiama „tokia, kokia yra“. Negarantuojame, kad video visada bus pasiekiamas: jis veikia tik tol, kol bent vienas dalyvis jį dalina.",
        ],
      },
      {
        id: "report",
        title: "12. Kaip pranešti apie neteisėtą turinį",
        paragraphs: [
          "Video puslapyje spauskite „Pranešti“ arba rašykite {operatorEmail}. Nurodykite video nuorodą, priežastį ir paaiškinimą, kodėl turinys, jūsų nuomone, yra neteisėtas. Jei norite atsakymo, nurodykite el. pašto adresą.",
          "Pranešimus nagrinėjame nedelsdami ir objektyviai. Neteisėtą turinį pašaliname. Jei nurodėte el. paštą, informuosime apie sprendimą.",
        ],
      },
      {
        id: "changes",
        title: "13. Pakeitimai",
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
          "Contact for all privacy, content and service questions: {operatorEmail}. This address is also the point of contact under the Digital Services Act (EU) 2022/2065. You can write in Lithuanian or English.",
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
          "Video description for public and unlisted videos: title, description, file name and type, duration, resolution, size, piece layout, file fingerprint, a SHA-256 checksum of every piece, an animated thumbnail, and one poster frame for link previews.",
          "For encrypted videos the server stores only the encrypted description, the salt, the IV, the checksums of the encrypted pieces and a hash of the room access token. The server cannot see the title, the thumbnail or the content.",
          "A SHA-256 hash of the owner token (the token itself stays in your browser) and timestamps: when the video was created, when somebody last seeded it, and when its owner was last active.",
          "IP address. The server uses it to keep connections, to limit request rates and connections, and to count distinct seeders. The IP address is kept only in server memory (at most 1 hour for rate limits, otherwise while you are connected) and is never written to the database. Technical logs of the hosting provider and the reverse proxy can keep the IP address for a short time for security.",
          "Content reports: the video ID, the reason, your explanation and, if you give it, an e-mail address for a reply. We do not store an IP address with a report.",
          "P2P chat messages travel only between browsers and are not stored on the server. Chat messages of encrypted videos are encrypted.",
        ],
      },
      {
        id: "peers",
        title: "4. What other peers can see",
        paragraphs: [
          "When you watch or seed a video, your browser connects directly to the other browsers of the same video. So the other peers of that video can see your public IP address, and on some networks also your local IP address. This is how P2P connections work.",
          "Only key holders can enter the room of an encrypted video: the server admits only browsers that present an access token derived from the key. Every key holder can still see the IP addresses of the other peers.",
          "If the video page shows the “Hide my IP” option and you turn it on, all traffic goes through the relay (TURN) server, and other peers see only the relay address.",
        ],
      },
      {
        id: "third-parties",
        title: "5. Recipients and third parties",
        items: [
          "The hosting provider that runs the server.",
          "STUN servers (Google LLC – stun.l.google.com, Cloudflare, Inc. – stun.cloudflare.com). Your browser asks them for its public address, so they receive your IP address. These companies can process data outside the EEA (USA) under the EU–US Data Privacy Framework.",
          "The relay (TURN) server, if enabled. Traffic through it is encrypted (DTLS).",
          "Other P2P peers (see section 4).",
          "Competent authorities – only when the law requires it, for example after a report of child sexual abuse material.",
          "Fonts are served from our own server. We use no Google Fonts, analytics, advertising or social media plug-ins.",
        ],
      },
      {
        id: "browser-storage",
        title: "6. Data in your browser",
        paragraphs: [
          "We use no cookies. Browser storage is used only to make the service work, so no consent is needed for it (Article 5(3) of the ePrivacy Directive):",
        ],
        items: [
          "localStorage: theme, language, chat nickname, whether you saw this notice, the “Hide my IP” setting.",
          "IndexedDB: the list of videos you uploaded or seed, owner tokens and keys of encrypted videos.",
          "OPFS (the private file system of the browser): downloaded video pieces and copies of the files you seed, so seeding continues after a reload.",
          "Service Worker: lets the browser play a video while it still arrives from other peers.",
        ],
      },
      {
        id: "purposes",
        title: "7. Purposes and legal bases",
        items: [
          "Providing the service (publishing videos, the gallery, connecting browsers) – Article 6(1)(b) GDPR.",
          "Security, abuse prevention, rate limiting and handling content reports – legitimate interest, Article 6(1)(f) GDPR.",
          "Handling notices of illegal content under the Digital Services Act – legal obligation, Article 6(1)(c) GDPR.",
        ],
      },
      {
        id: "retention",
        title: "8. How long we keep data",
        items: [
          "Video description – until the owner deletes it, or automatically: when nobody seeds the video for {seederDays} days, or when the owner is inactive for {ownerDays} days (the owner's browser reports activity automatically whenever the owner opens the site).",
          "Marker of a deleted video ID (so we can show “video removed”) – 365 days.",
          "Content reports – {reportDays} days.",
          "IP address in server memory – at most 1 hour (rate limits) or while the connection lasts.",
          "Data in your browser – until you delete it (“My Seeds”, “Clear OPFS cache”, or clearing site data in the browser).",
        ],
      },
      {
        id: "rights",
        title: "9. Your rights",
        paragraphs: [
          "You have the right to access, rectify and erase your data, to restrict or object to processing, and to data portability (Articles 15–21 GDPR). You can delete your own video with the “Delete listing” button.",
          "Because there are no accounts, we often cannot tell which data relates to you (Article 11 GDPR). When you contact us, give the video link and, if you can, show that you are its owner.",
          "Contact us at {operatorEmail}. We answer within one month.",
          "You also have the right to lodge a complaint with the State Data Protection Inspectorate of Lithuania (L. Sapiegos g. 17, LT-10312 Vilnius, www.vdai.lrv.lt) or with the supervisory authority of your country.",
        ],
      },
      {
        id: "security",
        title: "10. Security",
        paragraphs: [
          "We use HTTPS, a strict Content Security Policy, a SHA-256 check of every video piece, AES-256-GCM encryption for encrypted videos and rate limits. Owner tokens are stored on the server only as hashes. No system is fully secure, so keep your passwords and 1-click links safe.",
        ],
      },
      {
        id: "rules",
        title: "11. Rules of use",
        paragraphs: [
          "By using the service you accept these rules. The service is for people aged 14 or older.",
        ],
        items: [
          "Share only content that you own or have permission to share.",
          "Do not share illegal content, in particular child sexual abuse material (we report it to the police), content that infringes copyright, or content that incites violence, terrorism or hatred.",
          "Do not publish other people's personal data or intimate images without their consent.",
          "Do not spread malware, commit fraud or send spam.",
          "Do not disrupt the service, bypass its protections, fake seeder counts or scrape data.",
          "The administrator can remove content that breaks these rules at any time without notice.",
          "You are responsible for your content and for keeping the passwords of encrypted videos safe. The administrator cannot see the content of encrypted videos.",
          "The service is provided “as is”. We do not guarantee that a video is always available: it works only while at least one peer seeds it.",
        ],
      },
      {
        id: "report",
        title: "12. How to report illegal content",
        paragraphs: [
          "Press “Report” on the video page or write to {operatorEmail}. Give the video link, the reason, and an explanation why you think the content is illegal. If you want a reply, give an e-mail address.",
          "We review reports without undue delay and objectively. We remove illegal content. If you gave an e-mail address, we tell you our decision.",
        ],
      },
      {
        id: "changes",
        title: "13. Changes",
        paragraphs: [
          "We can update this page when the service or the law changes. The date of the last update is at the top of the page.",
        ],
      },
    ],
  },
};
