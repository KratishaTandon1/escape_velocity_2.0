export interface DemoTurn {
  id: number;
  channel: 0 | 1;
  speakerId: string;
  defaultLabel: string;
  startMs: number;
  endMs: number;
  text: string;
  translations?: Record<string, string>;
}

export const DEMO_MEETING_SCRIPT: DemoTurn[] = [
  {
    id: 1,
    channel: 0,
    speakerId: "ch0-spk0",
    defaultLabel: "You",
    startMs: 500,
    endMs: 4200,
    text: "Thanks everyone for hopping on. Let's finalize the Q2 CallNotes pricing tier and launch checklist.",
    translations: {
      es: "Gracias a todos por conectarse. Cerremos los precios del Q2 de CallNotes y la lista de lanzamiento.",
      hi: "सबका जुड़ने के लिए धन्यवाद। आइए Q2 CallNotes की प्राइसिंग और लॉन्च चेकलिस्ट को अंतिम रूप दें।",
      fr: "Merci à tous de vous joindre à nous. Finalisons la tarification T2 et la checklist de lancement.",
      de: "Danke an alle fürs Dazukommen. Lassen Sie uns die Q2-Preise und die Launch-Checkliste festlegen.",
    },
  },
  {
    id: 2,
    channel: 1,
    speakerId: "ch1-spk1",
    defaultLabel: "Speaker 1",
    startMs: 4800,
    endMs: 9800,
    text: "Sure! On pricing, after reviewing customer feedback, we decided to keep Pro at 19 dollars per seat monthly and include unlimited share links.",
    translations: {
      es: "Claro. En precios, tras revisar comentarios, decidimos mantener Pro en 19 dólares por usuario al mes con enlaces ilimitados.",
      hi: "बिल्कुल! प्राइसिंग पर हमने तय किया कि प्रो प्लान को 19 डॉलर प्रति सीट प्रति माह रखेंगे और अनलिमिटेड शेयर लिंक देंगे।",
      fr: "Bien sûr. Côté tarifs, nous avons décidé de maintenir Pro à 19 dollars par siège avec liens de partage illimités.",
      de: "Gerne. Beim Preis haben wir entschieden, Pro bei 19 Dollar pro Sitzplatz monatlich mit unbegrenzten Share-Links zu belassen.",
    },
  },
  {
    id: 3,
    channel: 1,
    speakerId: "ch1-spk2",
    defaultLabel: "Speaker 2",
    startMs: 10500,
    endMs: 15600,
    text: "Makes sense. Also, I will publish the updated Deepgram latency benchmarks by Thursday, May 14th, and wire up the Jira webhook tests.",
    translations: {
      es: "Tiene sentido. Publicaré los benchmarks de latencia de Deepgram antes del jueves 14 de mayo y prepararé las pruebas del webhook de Jira.",
      hi: "सही है। मैं गुरुवार 14 मई तक Deepgram लेटेंसी बेंचमार्क प्रकाशित करूंगा और Jira वेबहुक टेस्ट जोड़ूंगा।",
      fr: "Logique. Je publierai les benchmarks de latence Deepgram d'ici jeudi 14 mai et j'ajouterai les tests webhook Jira.",
      de: "Klingt gut. Ich veröffentliche die Deepgram-Latenz-Benchmarks bis Donnerstag, 14. Mai, und richte die Jira-Webhook-Tests ein.",
    },
  },
  {
    id: 4,
    channel: 0,
    speakerId: "ch0-spk0",
    defaultLabel: "You",
    startMs: 16200,
    endMs: 21400,
    text: "Great. Let's also lock the decision to launch public beta next Tuesday morning at 9 AM Pacific, with Chrome and Edge supported on day one.",
    translations: {
      es: "Genial. Confirmemos el lanzamiento de la beta pública el próximo martes a las 9 AM Pacífico, con soporte para Chrome y Edge desde el primer día.",
      hi: "बढ़िया। आइए यह निर्णय पक्का करें कि पब्लिक बीटा अगले मंगलवार सुबह 9 बजे शुरू होगा, पहले दिन से Chrome और Edge सपोर्ट के साथ।",
      fr: "Parfait. Validons le lancement de la bêta publique mardi prochain à 9h Pacifique, avec support Chrome et Edge dès le premier jour.",
      de: "Super. Halten wir die Entscheidung fest, die Public Beta nächsten Dienstag um 9 Uhr Pacific mit Chrome- und Edge-Support zu starten.",
    },
  },
  {
    id: 5,
    channel: 1,
    speakerId: "ch1-spk1",
    defaultLabel: "Speaker 1",
    startMs: 22100,
    endMs: 27400,
    text: "One action item for me: I will send the security review packet to enterprise pilot teams by Friday. One open question: do we need SOC2 wording on the share footer?",
    translations: {
      es: "Una tarea para mí: enviaré el paquete de revisión de seguridad a los equipos piloto antes del viernes. Una duda: ¿necesitamos texto SOC2 en el pie compartido?",
      hi: "मेरे लिए एक एक्शन आइटम: मैं शुक्रवार तक पायलट टीमों को सुरक्षा समीक्षा पैकेट भेजूंगा। एक खुला सवाल: क्या शेयर फुटर पर SOC2 टेक्स्ट चाहिए?",
      fr: "Une action pour moi : j'enverrai le dossier sécurité aux équipes pilotes d'ici vendredi. Question ouverte : faut-il une mention SOC2 en pied de page ?",
      de: "Eine Aufgabe für mich: Ich sende das Sicherheits-Paket bis Freitag an die Pilot-Teams. Offene Frage: Brauchen wir einen SOC2-Hinweis im Share-Footer?",
    },
  },
  {
    id: 6,
    channel: 1,
    speakerId: "ch1-spk2",
    defaultLabel: "Speaker 2",
    startMs: 28000,
    endMs: 32500,
    text: "Good catch. Let's check with legal before turning on the footer badge, and confirm whether Azure Speech diarization needs a separate pilot flag.",
    translations: {
      es: "Buen punto. Consultemos con legal antes de activar la insignia y confirmemos si la diarización de Azure Speech requiere un flag aparte.",
      hi: "अच्छा ध्यान दिलाया। बैज चालू करने से पहले लीगल से जांच कर लें, और पुष्टि करें कि क्या Azure Speech डायराइज़ेशन के लिए अलग फ्लैग चाहिए।",
      fr: "Bien vu. Vérifions avec le juridique avant d'activer le badge et confirmons si Azure Speech nécessite un flag pilote séparé.",
      de: "Guter Punkt. Klären wir das mit Legal vor dem Badge-Rollout und prüfen, ob Azure Speech ein eigenes Pilot-Flag braucht.",
    },
  },
  {
    id: 7,
    channel: 0,
    speakerId: "ch0-spk0",
    defaultLabel: "You",
    startMs: 33100,
    endMs: 37500,
    text: "Awesome, I'll follow up with legal tomorrow morning. Thanks all, talk soon!",
    translations: {
      es: "Perfecto, hablaré con legal mañana por la mañana. ¡Gracias a todos, hablamos pronto!",
      hi: "बहुत बढ़िया, मैं कल सुबह लीगल से फॉलो-अप करूंगा। सभी का धन्यवाद!",
      fr: "Parfait, je ferai le point avec le juridique demain matin. Merci à tous, à bientôt !",
      de: "Klasse, ich hake morgen früh bei Legal nach. Danke an alle, bis bald!",
    },
  },
];
