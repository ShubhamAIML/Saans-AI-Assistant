import { h, s, $, $$, byId, fill } from "./dom.js";
import { renderForecast, renderTable, renderLegend, LEVELS } from "./chart.js";

const IST = "Asia/Kolkata";
const AUTO_REFRESH_MS = 5 * 60 * 1000;
const state = {
  cfg: null, loc: null, geoCoords: null, userPickedLoc: false, lang: "en",
  personal: false, air: null, plan: null, ai: null, seq: 0, lastAirAt: 0, lastAutoTryAt: 0,
  user: null, account: null, savedProfiles: [], activeProfileId: null, activeEnv: null, sheetsEnabled: false, autoMatchedLocKey: "",
  dashEditId: null, dashLoc: null, timerEditId: null
};
let particleSystem = null;

const TOP_10_CITIES = [
  { id: "delhi", name: "Delhi", state: "Delhi", lat: 28.6139, lon: 77.2090 },
  { id: "mumbai", name: "Mumbai", state: "Maharashtra", lat: 19.0760, lon: 72.8777 },
  { id: "bengaluru", name: "Bengaluru", state: "Karnataka", lat: 12.9716, lon: 77.5946 },
  { id: "hyderabad", name: "Hyderabad", state: "Telangana", lat: 17.3850, lon: 78.4867 },
  { id: "chennai", name: "Chennai", state: "Tamil Nadu", lat: 13.0827, lon: 80.2707 },
  { id: "kolkata", name: "Kolkata", state: "West Bengal", lat: 22.5726, lon: 88.3639 },
  { id: "pune", name: "Pune", state: "Maharashtra", lat: 18.5204, lon: 73.8567 },
  { id: "ahmedabad", name: "Ahmedabad", state: "Gujarat", lat: 23.0225, lon: 72.5714 },
  { id: "jaipur", name: "Jaipur", state: "Rajasthan", lat: 26.9124, lon: 75.7873 },
  { id: "lucknow", name: "Lucknow", state: "Uttar Pradesh", lat: 26.8467, lon: 80.9462 },
];

let currentSelectedLabel = "";

function syncLocationUI(displayName) {
  currentSelectedLabel = displayName || "";
  const inp = byId("city-search");
  if (inp && displayName && document.activeElement !== inp) {
    inp.value = displayName;
  }
  const wrap = byId("selected-city");
  const nameEl = byId("selected-city-name");
  const stateEl = byId("selected-city-state");
  if (wrap && nameEl && stateEl) {
    if (displayName) {
      const parts = displayName.split(",").map((s) => s.trim()).filter(Boolean);
      nameEl.textContent = parts[0] || displayName;
      stateEl.textContent = parts.length > 1 ? `, ${parts.slice(1).join(", ")}` : "";
      wrap.hidden = false;
    } else {
      wrap.hidden = true;
    }
  }
}

const PERSONAS = [
  { label: "Family with two kids, Delhi", city: "delhi",
    p: { members: ["children"], mode: "car", km: 9, days: 5, sqft: 150, ceil: 9, cadr: 0 } },
  { label: "Noida car commuter", city: "noida",
    p: { members: [], mode: "car", km: 22, days: 5, sqft: 195, ceil: 9.5, cadr: 150 } },
  { label: "Older couple, Lucknow", city: "lucknow",
    p: { members: ["seniors", "respiratory"], mode: "wfh", km: 0, days: 0, sqft: 170, ceil: 10, cadr: 70 } },
  { label: "Student cyclist, Pune", city: "pune",
    p: { members: [], mode: "cycle", km: 6, days: 6, sqft: 120, ceil: 9, cadr: 0 } },
];

const I18N = {
  en: {
    navAir: "My air",
    navIndia: "India now",
    navProfile: "Profile",
    navAbout: "Data and method",
    useLocation: "Use my location",
    locating: "Detecting your location…",
    updating: "Updating air quality…",
    nearYou: "Near you",
    whatIsSafe: "What is safe today",
    next36: "The next 36 hours",
    yourDay: "Your day",
    indoorAir: "Indoor air",
    lowerEmission: "A lower-emission routine",
    askSaans: "Ask Saans",
    sourcesTitle: "Where these numbers came from",
    household: "Your household",
    householdHint: "Not saved anywhere. It is used only to build today's plan.",
    extraCare: "Who needs extra care?",
    children: "Children",
    seniors: "Older adults",
    respiratory: "Asthma, COPD or heart condition",
    pregnant: "Pregnancy",
    commuteLegend: "Your commute",
    commuteHow: "How do you travel?",
    commuteKm: "One-way distance (km)",
    commuteDays: "Days per week",
    homeLegend: "Your home",
    mainRoom: "Main room (sq ft)",
    ceilingHeight: "Ceiling height (ft)",
    cadr: "Air purifier CADR (CFM / cu ft per min, 0 if none)",
    buildPlan: "Build my plan",
    buildingPlan: "Building your plan…",
    chatPlaceholder: "Can my 6-year-old walk to school today?",
    ask: "Ask",
    chips: [
      "Can the kids play outside today?",
      "Which mask should I wear?",
      "Is it okay to open the windows?",
      "What should I avoid doing indoors?"
    ],
    verdictLabels: {
      kids: "Children playing outdoors",
      sensitive: "Walks for sensitive family members",
      exercise: "Outdoor exercise / jogging",
      commute: "Commute & errands",
      ventilation: "Opening windows"
    },
    status: { go: "Go", limit: "Limit", avoid: "Avoid" },
    cigsSuffix: "if you breathed this for 24 hours",
    whoSuffix: "the WHO 24-hour PM2.5 guideline",
    mainPollutantSuffix: "is the main pollutant",
    cleanestWindow: "Cleanest window",
    noCleanerWindow: "The forecast doesn't show a clearly cleaner window.",
    purifierCheck: "Purifier size check",
    roomSqFt: "Room (sq ft)",
    ceilingFt: "Ceiling (ft)",
    yourCadr: "Your CADR (CFM)",
    copyBrief: "Copy today's brief",
    copied: "Copied.",
    showWorstFirst: "Show worst first",
    showCleanestFirst: "Show cleanest first",
    geminiFailed: "Gemini didn't answer this time. Try asking again in a moment.",
    breathingScore: "Breathing score",
    liveMonitors: "Live monitors",
    modelEstimate: "Model estimate",
    trend7d: "7-day trend",
    ptsTo: "pts to",
    severeCeiling: "In Severe band",
    whyLabel: "Why?",
    hoverDetails: "Hover or tap a bar for details.",
    searchPlaceholder: "Search any Indian city, town or area…",
    searchEverywhere: "Search India for",
    alertsBtn: "Alerts",
    alertsOnBtn: "Alerts on",
    alertsOnToast: "Alerts turned on: you'll be notified whenever AQI reaches 150+.",
    alertsOnInAppToast: "In-app alerts turned on for AQI 150+.",
    alertsOffToast: "Alerts turned off.",
    refreshBtn: "Refresh",
    refreshing: "Refreshing live air data…",
    autoUpdatedToast: "Live air data updated",
    saveCard: "Save AQI card",
    cardSaved: "AQI card saved.",
    wxTemp: "Temp",
    wxHumidity: "Humidity",
    wxWind: "Wind",
    autoRefresh: "Auto-refreshing air quality…",
    emailTitle: "Send live air update via email",
    emailSub: "Type any email address to deliver today's AQI, PM2.5, and safety guidance straight to an inbox.",
    emailPlaceholder: "Enter email or friend's email (e.g. friend@gmail.com)",
    sendEmailBtn: "Send",
    emailSending: "Sending email…",
    emailSentSmtp: "Air quality report sent directly to",
    emailSmtpNeeded: "Direct sending needs SMTP setup in .env (SMTP_HOST, SMTP_USER, SMTP_PASS).",
    skyLabels: { sunny: "Sunny day", clear_night: "Clear night", partly_cloudy: "Partly cloudy", cloudy: "Cloudy day", fog: "Foggy & misty", rain: "Rainy", storm: "Thunderstorm" },
    filterCitiesPlaceholder: "Filter Indian cities…"
  },
  hi: {
    navAir: "मेरी हवा",
    navIndia: "पूरा भारत",
    navProfile: "प्रोफ़ाइल",
    navAbout: "डेटा और पद्धति",
    useLocation: "मेरा स्थान चुनें",
    locating: "आपका स्थान खोज रहे हैं…",
    updating: "वायु गुणवत्ता अपडेट हो रही है…",
    nearYou: "आपके पास",
    whatIsSafe: "आज क्या सुरक्षित है",
    next36: "अगले 36 घंटे का पूर्वानुमान",
    yourDay: "आपकी दिनचर्या",
    indoorAir: "घर के अंदर की हवा",
    lowerEmission: "कम प्रदूषण वाली आदतें",
    askSaans: "साँस से पूछें",
    sourcesTitle: "ये आँकड़े कहाँ से आए",
    household: "आपका परिवार",
    householdHint: "यह जानकारी कहीं सहेजी नहीं जाती। केवल आज की योजना बनाने के लिए है।",
    extraCare: "किन्हें अतिरिक्त देखभाल चाहिए?",
    children: "बच्चे",
    seniors: "बुजुर्ग सदस्य",
    respiratory: "अस्थमा, सांस या दिल की बीमारी",
    pregnant: "गर्भावस्था",
    commuteLegend: "आपकी यात्रा",
    commuteHow: "आप कैसे यात्रा करते हैं?",
    commuteKm: "एक तरफ की दूरी (किमी)",
    commuteDays: "सप्ताह में दिन",
    homeLegend: "आपका घर",
    mainRoom: "मुख्य कमरा (वर्ग फुट / sq ft)",
    ceilingHeight: "छत की ऊँचाई (फुट / ft)",
    cadr: "एयर प्यूरीफायर CADR (CFM / cu ft per min, न होने पर 0)",
    buildPlan: "मेरी योजना बनाएँ",
    buildingPlan: "आपकी योजना तैयार हो रही है…",
    chatPlaceholder: "क्या मेरा 6 साल का बच्चा आज स्कूल जा सकता है?",
    ask: "पूछें",
    chips: [
      "क्या आज बच्चे बाहर खेल सकते हैं?",
      "मुझे कौन सा मास्क पहनना चाहिए?",
      "क्या खिड़कियाँ खोलना सुरक्षित है?",
      "घर के अंदर किन चीज़ों से बचना चाहिए?"
    ],
    verdictLabels: {
      kids: "बच्चों का बाहर खेलना",
      sensitive: "संवेदनशील सदस्यों का टहलना",
      exercise: "बाहर कसरत / दौड़ना",
      commute: "सफ़र और दैनिक कार्य",
      ventilation: "खिड़कियाँ खोलना"
    },
    status: { go: "सुरक्षित", limit: "सीमित रखें", avoid: "बचें" },
    cigsSuffix: "सिगरेट के बराबर अगर आप इसे 24 घंटे सांस में लें",
    whoSuffix: "WHO 24-घंटे PM2.5 मानक की तुलना में",
    mainPollutantSuffix: "मुख्य प्रदूषक है",
    cleanestWindow: "सबसे स्वच्छ समय",
    noCleanerWindow: "पूर्वानुमान में स्पष्ट रूप से स्वच्छ समय नहीं दिख रहा है।",
    purifierCheck: "प्यूरीफायर आकार जाँचें",
    roomSqFt: "कमरा (sq ft)",
    ceilingFt: "छत (ft)",
    yourCadr: "आपका CADR (CFM)",
    copyBrief: "आज का विवरण कॉपी करें",
    copied: "कॉपी हो गया।",
    showWorstFirst: "सबसे खराब पहले",
    showCleanestFirst: "सबसे साफ पहले",
    geminiFailed: "साँस अभी उत्तर नहीं दे पाया। कृपया कुछ क्षण बाद पुनः पूछें।",
    breathingScore: "साँस स्कोर",
    liveMonitors: "लाइव मॉनिटर",
    modelEstimate: "मॉडल अनुमान",
    trend7d: "7-दिन का रुझान",
    ptsTo: "अंक दूर:",
    severeCeiling: "गंभीर श्रेणी में",
    whyLabel: "क्यों?",
    hoverDetails: "विवरण देखने के लिए बार पर टैप या होवर करें।",
    searchPlaceholder: "भारत का कोई भी शहर या क्षेत्र खोजें…",
    searchEverywhere: "पूरे भारत में खोजें:",
    alertsBtn: "अलर्ट",
    alertsOnBtn: "अलर्ट चालू",
    alertsOnToast: "अलर्ट चालू हो गए हैं: AQI 150+ होने पर सूचना मिलेगी।",
    alertsOnInAppToast: "AQI 150+ के लिए इन-ऐप अलर्ट चालू हो गए हैं।",
    alertsOffToast: "अलर्ट बंद कर दिए गए हैं।",
    refreshBtn: "रिफ्रेश",
    refreshing: "ताज़ा वायु डेटा ला रहे हैं…",
    autoUpdatedToast: "ताज़ा वायु डेटा अपडेट हो गया",
    saveCard: "AQI कार्ड सेव करें",
    cardSaved: "AQI कार्ड सेव हो गया।",
    wxTemp: "तापमान",
    wxHumidity: "नमी",
    wxWind: "हवा",
    autoRefresh: "वायु गुणवत्ता अपडेट हो रही है…",
    emailTitle: "ईमेल से लाइव वायु रिपोर्ट भेजें",
    emailSub: "किसी भी ईमेल पर आज का AQI, PM2.5 और सुरक्षा सलाह सीधे भेजें।",
    emailPlaceholder: "अपना या दोस्त का ईमेल लिखें…",
    sendEmailBtn: "भेजें",
    emailSending: "ईमेल भेजा जा रहा है…",
    emailSentSmtp: "रिपोर्ट सीधे भेज दी गई:",
    emailSmtpNeeded: "सीधे ईमेल भेजने के लिए .env में SMTP_HOST, SMTP_USER और SMTP_PASS सेट करें।",
    skyLabels: { sunny: "धूप वाला दिन", clear_night: "साफ़ रात", partly_cloudy: "आंशिक बादल", cloudy: "बादल छाए", fog: "कोहरा / धुंध", rain: "बारिश", storm: "आंधी-तूफ़ान" },
    filterCitiesPlaceholder: "शहर फ़िल्टर करें…"
  }
};

const PROVIDERS = { openaq: "OpenAQ ground monitors", cpcb: "CPCB via data.gov.in", "open-meteo": "Open-Meteo (CAMS model)" };
const LANG_NAMES = { en: "English", hi: "Hindi" };

/* ------------------------------------------------------------------ Particle Canvas Engine */
function createParticleSystem(canvas) {
  if (!canvas) return { setLevel: () => {}, setSky: () => {} };
  const ctx = canvas.getContext("2d");
  let width = 0, height = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
  let level = 2;
  let sky = "";
  let particles = [];
  let clouds = [];
  let drops = [];
  let stars = [];
  let currentCfg = null;
  let windPhase = 0;

  function buildCloud(randomX = true) {
    const scale = (width < 520 ? 0.65 : 0.9) + Math.random() * 0.45;
    const wApprox = 220 * scale;
    const puffs = [
      { dx: -56, dy: 12, r: 36 },
      { dx: -24, dy: -6, r: 46 },
      { dx: 18, dy: -12, r: 52 },
      { dx: 56, dy: 4, r: 40 },
      { dx: 84, dy: 18, r: 28 },
      { dx: 4, dy: 18, r: 38 },
    ].map((p) => ({
      dx: p.dx * scale,
      dy: p.dy * scale + (Math.random() - 0.5) * 6,
      r: p.r * (scale * (0.9 + Math.random() * 0.18)),
    }));
    return {
      x: randomX ? Math.random() * (width + wApprox) - wApprox * 0.5 : -wApprox * 0.85,
      y: height * (0.06 + Math.random() * 0.25),
      scale,
      vx: (0.10 + Math.random() * 0.18) * (sky === "storm" ? 1.45 : 1),
      opacity: (sky === "partly_cloudy" ? 0.68 : 0.84) + Math.random() * 0.14,
      puffs,
    };
  }

  function spawnDrop(atTop = false) {
    // Three realistic parallax rain layers (far mist, mid sheets, sparse fast close streaks)
    const r = Math.random();
    const layer = r < 0.48 ? 0 : r < 0.86 ? 1 : 2;
    const stormBoost = sky === "storm" ? 1.32 : 1.0;
    const len = layer === 0 ? 11 + Math.random() * 7 : layer === 1 ? 24 + Math.random() * 14 : 42 + Math.random() * 20;
    const vy = (layer === 0 ? 6.2 + Math.random() * 2.5 : layer === 1 ? 11.5 + Math.random() * 3.8 : 17.5 + Math.random() * 4.5) * stormBoost;
    const vxBase = -(layer === 0 ? 0.85 : layer === 1 ? 1.65 : 2.55) * stormBoost;
    const alpha = layer === 0 ? 0.13 + Math.random() * 0.08 : layer === 1 ? 0.24 + Math.random() * 0.14 : 0.28 + Math.random() * 0.16;
    return {
      layer,
      x: Math.random() * (width + 140) - 30,
      y: atTop ? -Math.random() * 70 : Math.random() * height,
      len,
      vxBase,
      vy,
      lw: layer === 0 ? 0.55 : layer === 1 ? 0.88 : 1.15,
      alpha,
    };
  }

  function syncWeatherFx() {
    const wantClouds = ["partly_cloudy", "cloudy", "rain", "storm"].includes(sky);
    if (wantClouds) {
      const goalC = sky === "partly_cloudy" ? 3 : sky === "cloudy" ? 5 : 6;
      while (clouds.length < goalC) clouds.push(buildCloud(true));
      if (clouds.length > goalC) clouds.length = goalC;
    } else {
      clouds = [];
    }

    if (sky === "rain" || sky === "storm") {
      const targetDrops = Math.round((width < 520 ? 90 : 165) * (sky === "storm" ? 1.45 : 1));
      while (drops.length < targetDrops) drops.push(spawnDrop(false));
      if (drops.length > targetDrops) drops.length = targetDrops;
    } else {
      drops = [];
    }
    if (sky === "clear_night") {
      const targetStars = width < 520 ? 22 : 40;
      while (stars.length < targetStars) {
        stars.push({
          x: Math.random() * width,
          y: Math.random() * (height * 0.62),
          r: Math.random() * 1.2 + 0.6,
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else {
      stars = [];
    }
  }

  function targetCount(cfg) {
    // Keep high visual richness on desktop and balanced density on narrow mobile viewports
    const factor = width < 520 ? 0.72 : width < 860 ? 0.88 : 1;
    return Math.round(cfg.count * factor);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    width = rect.width || window.innerWidth;
    height = rect.height || 360;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (currentCfg) syncCount();
    syncWeatherFx();
  }

  function getLevelConfig(lvl) {
    const dark = document.documentElement.dataset.theme === "dark";
    if (lvl <= 0) { // Good
      return {
        count: 95, speedY: 0.22, speedX: 0.12, sizeMin: 0.5, sizeMax: 1.35,
        colors: dark
          ? ["rgba(45,190,114,0.55)", "rgba(100,220,160,0.45)", "rgba(255,255,255,0.35)"]
          : ["rgba(255,255,255,0.82)", "rgba(180,245,225,0.72)", "rgba(135,230,185,0.62)"]
      };
    }
    if (lvl === 1) { // Satisfactory
      return {
        count: 175, speedY: 0.28, speedX: 0.24, sizeMin: 0.5, sizeMax: 1.5,
        colors: dark
          ? ["rgba(140,198,63,0.5)", "rgba(200,230,120,0.38)", "rgba(255,255,210,0.32)"]
          : ["rgba(250,250,235,0.78)", "rgba(180,230,170,0.68)", "rgba(235,225,140,0.62)"]
      };
    }
    if (lvl === 2) { // Moderate
      return {
        count: 280, speedY: 0.36, speedX: 0.42, sizeMin: 0.55, sizeMax: 1.75,
        colors: dark
          ? ["rgba(242,197,0,0.55)", "rgba(220,170,50,0.45)", "rgba(160,150,100,0.38)"]
          : ["rgba(245,210,95,0.78)", "rgba(225,180,75,0.72)", "rgba(195,195,195,0.48)"]
      };
    }
    if (lvl === 3) { // Poor
      return {
        count: 420, speedY: 0.48, speedX: 0.72, sizeMin: 0.65, sizeMax: 2.0,
        colors: dark
          ? ["rgba(242,140,27,0.58)", "rgba(200,100,30,0.5)", "rgba(130,100,80,0.42)"]
          : ["rgba(245,130,45,0.8)", "rgba(220,110,40,0.75)", "rgba(150,130,120,0.62)"]
      };
    }
    if (lvl === 4) { // Very Poor
      return {
        count: 580, speedY: 0.62, speedX: 0.98, sizeMin: 0.75, sizeMax: 2.2,
        colors: dark
          ? ["rgba(209,47,38,0.62)", "rgba(170,60,40,0.55)", "rgba(100,70,65,0.48)"]
          : ["rgba(230,60,60,0.85)", "rgba(195,85,45,0.8)", "rgba(120,100,95,0.72)"]
      };
    }
    // Severe (5)
    return {
      count: 760, speedY: 0.78, speedX: 1.25, sizeMin: 0.85, sizeMax: 2.4,
      colors: dark
        ? ["rgba(142,27,46,0.68)", "rgba(180,50,30,0.62)", "rgba(70,50,50,0.52)"]
        : ["rgba(190,25,45,0.9)", "rgba(225,75,40,0.85)", "rgba(80,70,70,0.82)"]
    };
  }

  function spawnParticle(cfg, atTop = false) {
    const color = cfg.colors[Math.floor(Math.random() * cfg.colors.length)];
    return {
      x: Math.random() * width,
      y: atTop ? -Math.random() * 14 : Math.random() * height,
      vx: (Math.random() - 0.5) * 0.25 + cfg.speedX,
      vy: (Math.random() * 0.35 + 0.65) * cfg.speedY,
      size: Math.random() * (cfg.sizeMax - cfg.sizeMin) + cfg.sizeMin,
      color,
      alpha: Math.random() * 0.38 + 0.32,
      pulse: Math.random() * Math.PI * 2,
    };
  }

  function syncCount() {
    const goal = targetCount(currentCfg);
    if (particles.length < goal) {
      while (particles.length < goal) particles.push(spawnParticle(currentCfg, false));
    } else if (particles.length > goal) {
      particles.length = goal;
    }
  }

  function reinit() {
    currentCfg = getLevelConfig(level);
    resize();
    particles = [];
    syncCount();
  }

  function drawClouds(dark) {
    if (!clouds.length) return;
    const isStormy = sky === "rain" || sky === "storm";
    for (let i = 0; i < clouds.length; i++) {
      const cl = clouds[i];
      cl.x += cl.vx;
      if (cl.x - 160 * cl.scale > width + 60) {
        Object.assign(cl, buildCloud(false));
      }
      ctx.save();
      ctx.globalAlpha = cl.opacity;
      for (let j = 0; j < cl.puffs.length; j++) {
        const pf = cl.puffs[j];
        const px = cl.x + pf.dx;
        const py = cl.y + pf.dy;
        const g = ctx.createRadialGradient(px - pf.r * 0.18, py - pf.r * 0.35, pf.r * 0.1, px, py, pf.r);
        if (dark) {
          g.addColorStop(0, isStormy ? "rgba(96, 118, 140, 0.42)" : "rgba(155, 182, 206, 0.32)");
          g.addColorStop(0.58, isStormy ? "rgba(48, 66, 86, 0.28)" : "rgba(86, 110, 134, 0.16)");
          g.addColorStop(1, "rgba(30, 44, 60, 0)");
        } else if (isStormy) {
          g.addColorStop(0, "rgba(186, 200, 214, 0.72)");
          g.addColorStop(0.55, "rgba(116, 136, 156, 0.48)");
          g.addColorStop(1, "rgba(96, 116, 136, 0)");
        } else {
          g.addColorStop(0, "rgba(255, 255, 255, 0.85)");
          g.addColorStop(0.58, "rgba(220, 232, 242, 0.46)");
          g.addColorStop(1, "rgba(200, 218, 232, 0)");
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, pf.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function updateAndDraw() {
    if (document.hidden) {
      requestAnimationFrame(updateAndDraw);
      return;
    }
    const dark = document.documentElement.dataset.theme === "dark";
    ctx.clearRect(0, 0, width, height);

    drawClouds(dark);

    const fadeStart = height * 0.58;
    const fadeRange = height - fadeStart || 1;
    const rainActive = sky === "rain" || sky === "storm";

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.pulse += 0.02;

      // Wrap horizontally so particle coverage stays even from left to right
      if (p.x > width + 16) p.x = -12;
      else if (p.x < -16) p.x = width + 12;

      // Disappear slowly as particle goes down, then respawn at top
      if (p.y >= height) {
        Object.assign(p, spawnParticle(currentCfg, true));
        continue;
      }

      let fade = 1.0;
      if (p.y > fadeStart) {
        fade = Math.max(0, 1 - (p.y - fadeStart) / fadeRange);
      } else if (p.y < 20) {
        fade = Math.max(0, Math.min(1, p.y / 20));
      }

      if (fade <= 0.01) continue;

      const currentAlpha = p.alpha * (rainActive ? 0.36 : 1) * fade * (0.86 + 0.14 * Math.sin(p.pulse));
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = currentAlpha;
      ctx.fill();
    }
    if (stars.length) {
      ctx.fillStyle = dark ? "#E8F0FF" : "#425B88";
      for (let i = 0; i < stars.length; i++) {
        const st = stars[i];
        st.phase += 0.025;
        ctx.globalAlpha = (dark ? 0.55 : 0.28) * (0.55 + 0.45 * Math.sin(st.phase));
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    if (drops.length) {
      windPhase += 0.012;
      const windSway = Math.sin(windPhase) * (sky === "storm" ? 0.95 : 0.42);
      const rainFadeY = height * 0.72;
      const rainFadeSpan = height - rainFadeY || 1;
      for (let i = 0; i < drops.length; i++) {
        const dr = drops[i];
        const gustScale = dr.layer === 0 ? 0.4 : dr.layer === 1 ? 0.85 : 1.15;
        const vx = dr.vxBase + windSway * gustScale;
        dr.x += vx;
        dr.y += dr.vy;

        if (dr.y > height + dr.len || dr.x < -50) {
          Object.assign(dr, spawnDrop(true));
          continue;
        }

        const vFade = dr.y > rainFadeY ? Math.max(0, 1 - (dr.y - rainFadeY) / rainFadeSpan) : 1;
        const alpha = dr.alpha * vFade;
        if (alpha <= 0.01) continue;

        const tailX = dr.x - vx * (dr.len / dr.vy);
        const tailY = dr.y - dr.len;
        const grad = ctx.createLinearGradient(tailX, tailY, dr.x, dr.y);
        if (dark) {
          grad.addColorStop(0, "rgba(186, 212, 236, 0)");
          grad.addColorStop(0.7, `rgba(198, 224, 246, ${(alpha * 0.65).toFixed(3)})`);
          grad.addColorStop(1, `rgba(232, 244, 255, ${alpha.toFixed(3)})`);
        } else {
          grad.addColorStop(0, "rgba(110, 145, 178, 0)");
          grad.addColorStop(0.7, `rgba(92, 134, 174, ${(alpha * 0.7).toFixed(3)})`);
          grad.addColorStop(1, `rgba(218, 236, 252, ${Math.min(0.65, alpha * 1.15).toFixed(3)})`);
        }
        ctx.strokeStyle = grad;
        ctx.lineWidth = dr.lw;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(dr.x, dr.y);
        ctx.stroke();
      }

      // Soft damp ground-mist veil near the bottom of the hero
      const mistGrad = ctx.createLinearGradient(0, height * 0.76, 0, height);
      mistGrad.addColorStop(0, dark ? "rgba(38, 62, 86, 0)" : "rgba(180, 206, 226, 0)");
      mistGrad.addColorStop(1, dark ? "rgba(38, 62, 86, 0.18)" : "rgba(210, 226, 238, 0.22)");
      ctx.fillStyle = mistGrad;
      ctx.fillRect(0, height * 0.76, width, height * 0.24);
    }

    requestAnimationFrame(updateAndDraw);
  }

  window.addEventListener("resize", resize);
  reinit();
  requestAnimationFrame(updateAndDraw);

  return {
    setLevel(lvl) {
      level = Math.max(0, Math.min(5, lvl));
      currentCfg = getLevelConfig(level);
      syncCount();
      particles.forEach((p) => {
        p.vx = (Math.random() - 0.5) * 0.25 + currentCfg.speedX;
        p.vy = (Math.random() * 0.35 + 0.65) * currentCfg.speedY;
        p.color = currentCfg.colors[Math.floor(Math.random() * currentCfg.colors.length)];
      });
    },
    setSky(nextSky) {
      sky = nextSky || "";
      syncWeatherFx();
    }
  };
}

/* ------------------------------------------------------------------ api */
class ApiError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.body = body; }
}
async function api(path, opts = {}) {
  let res;
  try { res = await fetch(path, { cache: "no-store", ...opts }); }
  catch { throw new ApiError("You seem to be offline. Check your connection and try again.", 0); }
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok) throw new ApiError(body?.message || `Request failed (${res.status}).`, res.status, body);
  return body;
}
const post = (path, data) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const del = (path) => api(path, { method: "DELETE" });

/* ------------------------------------------------------------------ formatting */
const fmtTime = (iso) => !iso ? "" : new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: IST }).replace(",", "") + " IST";
const fmtDate = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: IST });
};
const ago = (m) => m == null ? "" : m < 2 ? "just now" : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const num = (v) => v == null ? "–" : Math.round(v);

/* ------------------------------------------------------------------ form <-> profile */
function readProfile() {
  const n = (id, d) => { const el = byId(id); if (!el) return d; const v = el.value.trim(); return v === "" ? d : Number(v); };
  return {
    members: $$('input[name="members"]:checked').map((i) => i.value),
    commute: { mode: byId("commute-mode")?.value || "car", km: n("commute-km", 0), days: n("commute-days", 0) },
    home: { room_sqft: n("home-sqft", 160), ceiling_ft: n("home-ceil", 9), purifier_cadr_cfm: n("home-cadr", 0) },
    environment: state.activeEnv || {},
    lang: state.lang,
  };
}
function writeProfile(p) {
  const setVal = (id, v) => { const el = byId(id); if (el) el.value = v; };
  $$('input[name="members"]').forEach((i) => { i.checked = p.members.includes(i.value); });
  setVal("commute-mode", p.mode); setVal("commute-km", p.km); setVal("commute-days", p.days);
  setVal("home-sqft", p.sqft); setVal("home-ceil", p.ceil); setVal("home-cadr", p.cadr);
  syncCommute();
}
function writeProfileFromServer(p) {
  if (!p) return;
  state.activeEnv = p.environment || null;
  writeProfile({
    members: p.members || [],
    mode: p.commute?.mode || "car",
    km: p.commute?.km ?? 10,
    days: p.commute?.days ?? 5,
    sqft: p.home?.room_sqft ?? 160,
    ceil: p.home?.ceiling_ft ?? 9,
    cadr: p.home?.purifier_cadr_cfm ?? 0,
  });
}
function haversineKm(la1, lo1, la2, lo2) {
  const R = 6371.0088;
  const r1 = (la1 * Math.PI) / 180, r2 = (la2 * Math.PI) / 180;
  const dp = ((la2 - la1) * Math.PI) / 180, dl = ((lo2 - lo1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(r1) * Math.cos(r2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function findMatchingProfile(loc, air) {
  if (!state.savedProfiles.length || !loc) return null;
  const cid = air?.location?.city_id || loc.city || null;
  if (cid) {
    const byCid = state.savedProfiles.find((sp) => sp.location?.city_id === cid);
    if (byCid) return byCid;
  }
  const nameBase = (air?.location?.name || loc.name || "").split(",")[0].trim().toLowerCase();
  if (nameBase) {
    const byName = state.savedProfiles.find((sp) => (sp.location?.name || "").split(",")[0].trim().toLowerCase() === nameBase);
    if (byName) return byName;
  }
  if (loc.lat != null && loc.lon != null) {
    return state.savedProfiles.find((sp) => sp.location?.lat != null && haversineKm(loc.lat, loc.lon, sp.location.lat, sp.location.lon) <= 20) || null;
  }
  return null;
}
function syncCommute(modeId = "commute-mode", kmId = "commute-km", daysId = "commute-days") {
  const modeEl = byId(modeId);
  const kmEl = byId(kmId);
  const daysEl = byId(daysId);
  if (!modeEl || !kmEl || !daysEl) return;
  const wfh = modeEl.value === "wfh";
  kmEl.disabled = wfh;
  daysEl.disabled = wfh;
}
function validateForm(formId = "profile-form") {
  for (const input of $$(`#${formId} input[type=number]`)) {
    if (input.disabled || input.checkValidity()) continue;
    const label = input.closest("label").querySelector("span").textContent.replace(/\(.*\)/, "").trim();
    return `${label} must be between ${input.min} and ${input.max}.`;
  }
  return "";
}

/* ------------------------------------------------------------------ visual states */
function setBusy(on, ai) {
  byId("results").setAttribute("aria-busy", String(on));
  const b = byId("build");
  const t = I18N[state.lang] || I18N.en;
  b.disabled = on && ai;
  b.textContent = on && ai ? t.buildingPlan : t.buildPlan;
}

function setLocationUpdating(on, message, { mode = "air" } = {}) {
  const hero = byId("hero");
  const ind = byId("loc-indicator");
  const indText = byId("loc-indicator-text");
  const loader = byId("air-loader");
  const loaderTitle = byId("air-loader-title");
  const loaderSub = byId("air-loader-sub");
  const layoutEl = byId("main-layout");
  const geoText = byId("geo-text");
  const t = I18N[state.lang] || I18N.en;

  if (on) {
    if (hero) {
      hero.classList.remove("is-revealed");
      hero.classList.add("is-updating", "is-fetching");
    }
    if (layoutEl) layoutEl.hidden = true;
    if (loader) {
      if (loaderTitle) loaderTitle.textContent = message || (mode === "locating" ? t.locating : (t.updating || "Fetching live air quality…"));
      if (loaderSub) {
        loaderSub.textContent = mode === "locating"
          ? "Pinpointing your coordinates & nearest Indian monitors"
          : "Syncing live ground sensors, 36h forecast & local weather";
      }
      loader.hidden = false;
    }
    if (ind) {
      if (indText && message) indText.textContent = message;
      ind.hidden = true;
    }
    if (geoText) geoText.textContent = mode === "locating" ? t.locating : t.useLocation;
  } else {
    if (hero) hero.classList.remove("is-updating", "is-fetching");
    if (loader) loader.hidden = true;
    if (ind) ind.hidden = true;
    if (geoText) geoText.textContent = t.useLocation;
  }
}

function showError(title, text, retry) {
  const box = byId("error");
  fill(box, h("h2", { text: title }), h("p", { text }), retry && h("button", { type: "button", class: "btn-quiet", text: "Try again", onclick: retry }));
  box.hidden = false;
}
const hideError = () => { byId("error").hidden = true; };

function showSkeleton() {
  for (const id of ["sec-verdicts", "sec-forecast", "sec-daily"]) {
    const sec = byId(id);
    if (!sec) continue;
    const h2 = sec.querySelector("h2");
    const inner = document.createElement("div");
    inner.dataset.skeleton = "1";
    for (let i = 0; i < 3; i++) {
      const d = document.createElement("div");
      d.className = "shimmer-loading";
      d.style.cssText = `height:${i === 0 ? "2rem" : "1.1rem"};margin-bottom:.5rem;border-radius:6px;`;
      inner.appendChild(d);
    }
    if (h2 && h2.nextSibling) sec.insertBefore(inner, h2.nextSibling);
    else sec.appendChild(inner);
  }
}
function clearSkeleton() {
  document.querySelectorAll("[data-skeleton='1']").forEach((el) => el.remove());
}

async function load({ ai, message, refresh = true, background = false, planOnly = false } = {}) {
  if (!state.loc) return;
  const layoutEl = byId("main-layout");
  const resultsEl = byId("results");
  const seq = ++state.seq;
  const rBtn = byId("refresh-btn");
  if ((refresh || background) && rBtn) {
    rBtn.classList.add("is-refreshing");
    rBtn.disabled = true;
  }
  const usePlanOnly = Boolean(planOnly && state.air);
  if (!background) {
    setBusy(true, ai);
    hideError();
    if (usePlanOnly) {
      if (resultsEl) resultsEl.classList.add("is-plan-updating");
    } else {
      setLocationUpdating(true, message || I18N[state.lang]?.updating || "Fetching live air quality…", { mode: "air" });
    }
  }
  try {
    const data = await post("/api/plan", { location: state.loc, profile: readProfile(), ai, refresh });
    if (seq !== state.seq) return;
    if (ai) state.personal = true;
    const prevAqi = state.air?.current?.naqi?.value;
    Object.assign(state, { air: data.air, plan: data.plan, ai: data.ai, lastAirAt: Date.now() });
    clearSkeleton();
    renderAll({ skipHeroReveal: usePlanOnly });
    if (!background && state.user && state.savedProfiles.length) {
      maybeApplyProfileForLocation(state.loc, data.air);
    }
    const newAqi = data.air?.current?.naqi?.value;
    if (background && prevAqi != null && newAqi != null && prevAqi !== newAqi) {
      const t = I18N[state.lang] || I18N.en;
      showToast(`${t.autoUpdatedToast || "Live air data updated"}: AQI ${newAqi} (${data.air.current.naqi.category})`, "info", 3200);
    }
  } catch (e) {
    if (seq !== state.seq) return;
    clearSkeleton();
    if (background && state.air) return;
    if (layoutEl) layoutEl.hidden = false;
    if (state.loc.lat && e.message && e.message.includes("India only")) {
      state.loc = { lat: 28.6139, lon: 77.2090, name: "Delhi" };
      syncLocationUI("Delhi");
      showError("Location outside India", "Saans currently covers locations in India only. Defaulting to Delhi.");
      load({ ai, refresh: true, message: "Defaulting to Delhi…" });
      return;
    }
    if (e.status === 503 && e.body?.error === "air_data_unavailable") {
      if (!state.air) {
        byId("verdict").textContent = "Live air data isn't reachable.";
        byId("summary").textContent = "Saans won't show numbers it can't verify. Check back in a few minutes.";
      }
      showError("No live air-quality source answered",
        "Every provider failed, so there is nothing real to show for this place right now. Saans never fills the gap with made-up values.",
        () => load({ ai, refresh }));
    } else {
      showError(e.status === 429 ? "Slow down for a minute" : "Couldn't build the plan", e.message, () => load({ ai, refresh }));
    }
  } finally {
    if (seq === state.seq) {
      if (!background) {
        setBusy(false, ai);
        if (resultsEl) resultsEl.classList.remove("is-plan-updating");
        setLocationUpdating(false);
      }
      if (rBtn) {
        rBtn.classList.remove("is-refreshing");
        rBtn.disabled = false;
      }
    }
  }
}

/* ------------------------------------------------------------------ rendering */
function saveAqiHistory(air) {
  const cityId = air.location.city_id || "geo";
  const key = `saans_history_${cityId}`;
  let hist = [];
  try { hist = JSON.parse(localStorage.getItem(key) || "[]"); } catch { hist = []; }
  const today = new Date().toISOString().slice(0, 10);
  // Update or add today's entry
  const idx = hist.findIndex((e) => e.date === today);
  const entry = { date: today, aqi: air.current.naqi.value, level: air.current.naqi.level };
  if (idx >= 0) hist[idx] = entry; else hist.push(entry);
  // Keep last 7 days
  hist = hist.sort((a, b) => a.date.localeCompare(b.date)).slice(-7);
  try { localStorage.setItem(key, JSON.stringify(hist)); } catch { /* ignore */ }
  return hist;
}

function setupScrollReveal() {
  const blocks = document.querySelectorAll("#results .block:not([hidden])");
  if (!blocks.length) return;
  blocks.forEach((b, idx) => {
    b.style.setProperty("--reveal-d", `${Math.min(idx, 6) * 55}ms`);
    b.classList.add("is-visible");
  });
}

function renderPersonalSuggestions(plan) {
  const sec = byId("sec-personal");
  const grid = byId("personal-sugs");
  const titleEl = byId("h-personal");
  if (!sec || !grid) return;
  const items = plan?.personal_suggestions || [];
  if (!state.user && !items.length) {
    sec.hidden = true;
    return;
  }
  const name = state.account?.display_name || state.user?.name || "";
  if (titleEl) {
    titleEl.textContent = name ? `Personalized suggestions for ${name}` : "Personalized suggestions";
  }
  if (!items.length) {
    fill(grid, h("article", { class: "psug-card" },
      h("span", { class: "psug-tag", text: "Profile" }),
      h("h3", { class: "psug-title", text: "Complete your detailed profile for smarter suggestions" }),
      h("p", { class: "psug-detail", text: "Add your age group, health triggers, usual outdoor routine time, and exercise type in the Profile Dashboard." }),
      h("p", { class: "psug-why", text: "Saans compares your schedule against the next 36-hour AQI curve to give tailored recommendations." })
    ));
  } else {
    fill(grid, items.map((ps) => h("article", { class: "psug-card" },
      h("span", { class: "psug-tag", text: ps.tag || "Personal" }),
      h("h3", { class: "psug-title", text: ps.title }),
      h("p", { class: "psug-detail", text: ps.detail }),
      h("p", { class: "psug-why", text: ps.why })
    )));
  }
  sec.hidden = false;
  sec.classList.remove("is-visible");
}

function renderAll({ skipHeroReveal = false } = {}) {
  const { air, plan } = state;
  const hero = byId("hero");
  const loader = byId("air-loader");
  const layoutEl = byId("main-layout");
  const resultsEl = byId("results");
  if (loader) loader.hidden = true;
  if (resultsEl) resultsEl.classList.remove("is-plan-updating");
  if (hero) {
    hero.classList.remove("is-fetching", "is-updating");
    if (!skipHeroReveal) {
      hero.classList.remove("is-revealed");
      void hero.offsetWidth;
      hero.classList.add("is-revealed");
    }
  }
  if (layoutEl) layoutEl.hidden = false;
  for (const id of ["sec-email", "sec-verdicts", "sec-forecast", "sec-daily", "sec-indoor", "sec-sustain", "sec-trail"]) {
    const el = byId(id);
    if (el) { el.hidden = false; el.classList.remove("is-visible"); }
  }
  const chatFloat = byId("chat-floating");
  if (chatFloat) chatFloat.hidden = false;
  const l = state.lang === "hi" ? "hi" : "en";
  for (const id of ["verdict", "summary", "results"]) byId(id).lang = l;
  renderHero(air, plan);
  renderAiNote();
  renderPersonalSuggestions(plan);
  renderVerdicts(plan);
  renderForecastSection(air, plan);
  renderDaily(plan);
  renderIndoor(plan);
  renderSustain(plan);
  renderTrail(air, plan);
  document.title = `${air.location.name}: AQI ${air.current.naqi.value} (${air.current.naqi.category}) – Saans`;
  // Trigger smooth staggered reveal so every loaded section animates in cleanly
  requestAnimationFrame(() => requestAnimationFrame(setupScrollReveal));
}

function describeSource(air) {
  const s = air.source, when = s.age_minutes != null ? `updated ${ago(s.age_minutes)}` : "";
  if (state.lang === "hi") {
    if (s.kind === "measured") {
      const near = s.nearest_km != null ? `, निकटतम ${s.nearest_km} किमी दूर` : "";
      return `${s.stations} मॉनिटर रिपोर्ट कर रहे हैं${near}; ${when} • हर 5 मिनट में ऑटो-अपडेट`;
    }
    return `कोई लाइव मॉनिटर उपलब्ध नहीं था। यह CAMS वायुमंडलीय मॉडल का अनुमान है, ${when} • हर 5 मिनट में ऑटो-अपडेट`;
  }
  if (s.kind === "measured") {
    const near = s.nearest_km != null ? `, nearest ${s.nearest_km} km away` : "";
    return `${plural(s.stations, "monitor")} reporting${near}; ${when} • auto-updates every 5 min`;
  }
  return `No live monitor was reachable. These values come from the CAMS model, ${when} • auto-updates every 5 min`;
}

function skySvg(sky) {
  const mk = (paths) => s("svg", {
    width: 16, height: 16, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", "stroke-width": 2.1, "stroke-linecap": "round", "stroke-linejoin": "round",
    "aria-hidden": "true"
  }, paths.map(([tag, attrs]) => s(tag, attrs)));
  if (sky === "sunny") {
    return mk([["circle", { cx: 12, cy: 12, r: 4 }], ["path", { d: "M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" }]]);
  }
  if (sky === "clear_night") {
    return mk([["path", { d: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" }]]);
  }
  if (sky === "rain") {
    return mk([["path", { d: "M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24" }], ["path", { d: "M16 14v6m-8-6v6m4-4v6" }]]);
  }
  if (sky === "storm") {
    return mk([["path", { d: "M6 16.3A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.97" }], ["path", { d: "m13 12-3 5h4l-3 5" }]]);
  }
  if (sky === "fog") {
    return mk([["path", { d: "M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24" }], ["path", { d: "M5 19h14M7 22h10" }]]);
  }
  if (sky === "partly_cloudy") {
    return mk([["path", { d: "M12 2v2m-7.07.93 1.41 1.41M20 12h2m-2.93-7.07-1.41 1.41" }], ["path", { d: "M15.94 12.1A4 4 0 0 0 9.5 8.6" }], ["path", { d: "M17.5 21H9a4.5 4.5 0 0 1-.89-8.91 5.5 5.5 0 0 1 10.67 1.24A3.5 3.5 0 0 1 17.5 21Z" }]]);
  }
  // cloudy / default
  return mk([["path", { d: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" }]]);
}

function renderHero(air, plan) {
  const n = air.current.naqi, c = air.current;
  const wx = air.weather || {};
  const t = I18N[state.lang] || I18N.en;
  const heroEl = byId("hero");
  heroEl.dataset.level = n.level;
  if (wx.sky) heroEl.dataset.sky = wx.sky;
  else delete heroEl.dataset.sky;
  if (particleSystem) {
    particleSystem.setLevel(n.level);
    particleSystem.setSky(wx.sky || "");
  }

  const skyPill = byId("sky-pill");
  if (skyPill) {
    const skyKey = wx.sky || "";
    const condLabel = (skyKey && t.skyLabels?.[skyKey]) || wx.condition || "";
    const dateStr = fmtDate(air.fetched_at || air.source?.observed_at);
    const parts = [];
    if (skyKey) parts.push(h("span", { class: "sky-ico" }, skySvg(skyKey)));
    if (condLabel) parts.push(h("strong", { text: condLabel }));
    if (wx.precipitation_mm != null && wx.precipitation_mm > 0) {
      parts.push(h("span", { class: "sky-date", text: `${wx.precipitation_mm} mm` }));
    }
    if (dateStr) {
      if (condLabel) parts.push(h("span", { class: "sky-date", text: "•" }));
      parts.push(h("span", { class: "sky-date", text: dateStr }));
    }
    skyPill.className = `sky-pill${skyKey ? ` is-${skyKey}` : ""}`;
    fill(skyPill, parts);
    skyPill.hidden = parts.length === 0;
  }

  byId("verdict").textContent = plan.headline;
  byId("summary").textContent = plan.summary;
  byId("aqi-cat").textContent = n.category;
  byId("aqi-dom").textContent = `${n.dominant} ${t.mainPollutantSuffix}`;

  // Smooth AQI number count-up + CSS-eased arc sweep
  const numEl = byId("aqi-num");
  const startVal = Number(numEl.textContent) || 0;
  const endVal = Math.round(n.value);
  const startAt = performance.now();
  const countUp = (now) => {
    const p = Math.min(1, (now - startAt) / 550);
    const eased = 1 - Math.pow(1 - p, 3);
    numEl.textContent = Math.round(startVal + (endVal - startVal) * eased);
    if (p < 1) requestAnimationFrame(countUp);
    else numEl.textContent = endVal;
  };
  requestAnimationFrame(countUp);
  byId("arc").setAttribute("stroke-dasharray", `${Math.min(100, n.value / 5)} 100`);

  // Breathing score badge
  const bBadge = byId("breathing-badge");
  if (bBadge && plan.breathing_score != null) {
    bBadge.textContent = `${t.breathingScore}: ${plan.breathing_score}/100`;
    bBadge.hidden = false;
  }

  // Weather telemetry cards (separate dedicated dock under AQI ring)
  const wxStrip = byId("weather-strip");
  if (wxStrip) {
    const wxSvg = (dPaths) => s("svg", {
      width: 16, height: 16, viewBox: "0 0 24 24", fill: "none",
      stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round",
      "aria-hidden": "true"
    }, dPaths.map((d) => s("path", { d })));
    const makeWxCard = (cls, dPaths, val, lbl) => h("div", { class: `weather-card ${cls}` },
      h("span", { class: "wx-ico" }, wxSvg(dPaths)),
      h("strong", { class: "wx-val", text: val }),
      h("span", { class: "wx-lbl", text: lbl }));
    const cards = [];
    if (wx.temp_c != null) {
      cards.push(makeWxCard("wx-temp", ["M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0Z"],
        `${Math.round(wx.temp_c)}°C`, t.wxTemp || "Temp"));
    }
    if (wx.humidity != null) {
      cards.push(makeWxCard("wx-hum", ["M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"],
        `${Math.round(wx.humidity)}%`, t.wxHumidity || "Humidity"));
    }
    if (wx.wind_kmh != null) {
      cards.push(makeWxCard("wx-wind", ["M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2", "M9.6 4.6A2 2 0 1 1 11 8H2", "M12.6 19.4A2 2 0 1 0 14 16H2"],
        `${Math.round(wx.wind_kmh)} km/h`, t.wxWind || "Wind"));
    }
    fill(wxStrip, cards);
    wxStrip.hidden = cards.length === 0;
  }

  const measured = air.source.kind === "measured";
  fill(byId("freshness"),
    h("span", { class: `badge ${measured ? "measured" : "model"}`, text: measured ? t.liveMonitors : t.modelEstimate }),
    h("span", { text: describeSource(air) }));

  const pm = (k) => air.components[k] === "measured" ? "measured" : "model";
  const items = [
    ["PM2.5", c.pm25, pm("pm25")],
    ["PM10", c.pm10, pm("pm10")],
    ["NO₂", c.no2, "model"],
    ["O₃", c.o3, "model"],
    ["SO₂", c.so2, "model"],
    ["CO", c.co, "model"],
  ].filter(([, v]) => v != null);
  fill(byId("pollutants"), items.map(([k, v, src]) => {
    const isDom = n.dominant === k;
    return h("li", { class: `pollutant-card${isDom ? " is-dominant" : ""}` },
      h("div", { class: "p-top" },
        h("span", { class: "k", text: k }),
        h("span", { class: `p-src ${src}`, text: src })),
      h("strong", { class: "v", text: num(v) }),
      h("span", { class: "u", text: "µg/m³" }));
  }));

  fill(byId("facts"),
    h("div", {}, h("dt", { text: `≈${plan.cigarettes}` }), h("dd", { text: `${plan.cigarettes} ${t.cigsSuffix}` })),
    plan.pm25_vs_who && h("div", {}, h("dt", { text: `${plan.pm25_vs_who}×` }), h("dd", { text: t.whoSuffix })));

  // keep the search input & quick-pick chips in sync with resolved location
  syncLocationUI(air.location.name);

  // AQI Band Progress indicator
  const bandEl = byId("aqi-band-progress");
  if (bandEl) {
    const bands = [0, 51, 101, 201, 301, 401, 501];
    const bandNames = ["Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe"];
    const aqi = n.value;
    const upperIdx = bands.findIndex((b) => b > aqi);
    if (upperIdx > 0) {
      const lower = bands[upperIdx - 1];
      const upper = bands[upperIdx];
      const pct = Math.max(0, Math.min(100, Math.round(((aqi - lower) / (upper - lower)) * 100)));
      const ptsFrom = Math.max(0, upper - aqi);
      const nextBand = bandNames[upperIdx];
      const prog = h("progress", { max: 100, value: pct });
      const labelText = nextBand ? `${ptsFrom} ${t.ptsTo} ${nextBand}` : t.severeCeiling;
      bandEl.className = `aqi-band-progress lv-${n.level}`;
      fill(bandEl, h("span", { class: "band-label", text: labelText }), prog, h("span", { class: "band-pts", text: `${pct}%` }));
      bandEl.hidden = false;
    } else {
      bandEl.hidden = true;
    }
  }

  // 7-day AQI History Sparkline
  const hist = saveAqiHistory(air);
  const sparkWrap = byId("sparkline-wrap");
  if (sparkWrap && hist.length >= 2) {
    const W = 80, H = 28;
    const vals = hist.map((e) => e.aqi);
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const range = maxV - minV || 1;
    const pts = hist.map((e, i) => {
      const x = (i / (hist.length - 1)) * W;
      const y = H - ((e.aqi - minV) / range) * (H - 4) - 2;
      return { x, y, aqi: e.aqi, level: e.level, date: e.date };
    });
    const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const lastPt = pts[pts.length - 1];
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", W); svg.setAttribute("height", H);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "sparkline-svg");
    svg.setAttribute("aria-label", `7-day AQI history from ${vals[0]} to ${vals[vals.length - 1]}`);
    const pathEl = document.createElementNS(svgNS, "path");
    pathEl.setAttribute("d", pathD); pathEl.setAttribute("fill", "none");
    pathEl.setAttribute("stroke", "var(--c, #F2C500)"); pathEl.setAttribute("stroke-width", "2");
    pathEl.setAttribute("stroke-linecap", "round"); pathEl.setAttribute("stroke-linejoin", "round");
    pathEl.setAttribute("opacity", "0.9");
    svg.appendChild(pathEl);
    pts.forEach((p) => {
      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", p.x.toFixed(1)); dot.setAttribute("cy", p.y.toFixed(1));
      dot.setAttribute("r", p === lastPt ? "3.5" : "2.5");
      dot.setAttribute("fill", p === lastPt ? "var(--c, #F2C500)" : "var(--surface, #fff)");
      dot.setAttribute("stroke", "var(--c, #F2C500)"); dot.setAttribute("stroke-width", "1.5");
      svg.appendChild(dot);
    });
    fill(sparkWrap, h("span", { text: t.trend7d }), svg);
    sparkWrap.hidden = false;
  } else if (sparkWrap) {
    sparkWrap.hidden = true;
  }

  checkAlert(air, plan);
}

const ALERTS_KEY = "saans_alerts_enabled";
let alertBannerTimer = null;
let toastTimer = null;

function isAlertsEnabled() {
  try { return localStorage.getItem(ALERTS_KEY) === "1"; } catch { return false; }
}

function setAlertsEnabled(on) {
  try { localStorage.setItem(ALERTS_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  syncAlertsUI();
}

function syncAlertsUI() {
  const btn = byId("notify-btn");
  const txt = byId("notify-text");
  const t = I18N[state.lang] || I18N.en;
  const on = isAlertsEnabled();
  if (btn) {
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  }
  if (txt) {
    txt.textContent = on ? (t.alertsOnBtn || "Alerts on") : (t.alertsBtn || "Alerts");
  }
}

function showToast(text, variant = "info", durationMs = 3400) {
  const region = byId("toast-region");
  if (!region) {
    const sr = byId("toast");
    if (sr) sr.textContent = text;
    return;
  }
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  fill(region);
  const el = h("div", { class: `toast is-${variant}`, role: "status" },
    h("span", { class: "toast-dot", "aria-hidden": "true" }),
    h("span", { class: "toast-text", text }));
  region.appendChild(el);
  requestAnimationFrame(() => el.classList.add("is-visible"));
  if (durationMs > 0) {
    toastTimer = setTimeout(() => {
      el.classList.remove("is-visible");
      setTimeout(() => { if (el.parentNode) el.remove(); }, 240);
    }, durationMs);
  }
}

function showAlertBanner(text, variant = "warn", autoHideMs = 0) {
  const box = byId("alert-banner");
  if (!box) return;
  if (alertBannerTimer) { clearTimeout(alertBannerTimer); alertBannerTimer = null; }
  box.textContent = text;
  box.className = `alert-banner${variant === "severe" ? " is-severe" : variant === "info" ? " is-info" : ""}`;
  box.hidden = false;
  if (autoHideMs > 0) {
    alertBannerTimer = setTimeout(() => { box.hidden = true; }, autoHideMs);
  }
}

async function sendBrowserNotification(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return false;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.showNotification) {
        await reg.showNotification(title, { body, icon: "/static/favicon.svg" });
        return true;
      }
    }
    new Notification(title, { body, icon: "/static/favicon.svg" });
    return true;
  } catch {
    return false;
  }
}

function checkAlert(air, plan, force = false) {
  const box = byId("alert-banner");
  if (!isAlertsEnabled()) {
    if (box && !alertBannerTimer) box.hidden = true;
    return;
  }
  const aqi = air.current.naqi.value;
  const threshold = Number(state.account?.alert_aqi) || 150;
  if (aqi >= threshold) {
    showAlertBanner(`AQI Alert: ${air.location.name} is at AQI ${aqi} (${air.current.naqi.category}). ${plan.headline}`,
      aqi >= 300 ? "severe" : "warn");
  } else if (box && !alertBannerTimer) {
    box.hidden = true;
  }

  const lastAlertKey = "saans_last_alert";
  const lastAlert = parseInt(localStorage.getItem(lastAlertKey) || "0", 10);
  if (!force && Date.now() - lastAlert < 4 * 3600 * 1000) return;
  if (aqi >= threshold) {
    sendBrowserNotification(`Saans Alert: AQI ${aqi} in ${air.location.name}`,
      `${plan.headline} ${plan.summary.split(".")[0]}.`);
    try { localStorage.setItem(lastAlertKey, Date.now().toString()); } catch { /* ignore */ }
  }
}

function renderSidebarPersonalSummary() {
  const box = byId("sidebar-personal-summary");
  const tagsEl = byId("sidebar-personal-tags");
  const titleEl = byId("sidebar-personal-title");
  if (!box || !tagsEl) return;
  if (!state.user) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const acc = state.account || {};
  const name = acc.display_name || state.user.name || "";
  if (titleEl) titleEl.textContent = name ? `${name}'s profile` : "Your profile";

  const LABELS = {
    early_morning: "5–8 am routine", morning: "8–11 am routine", afternoon: "12–4 pm routine",
    evening: "5–8 pm routine", night: "8–11 pm routine",
    walking: "Walking", running: "Running", cycling: "Cycling", yoga_outdoor: "Yoga", sports: "Sports",
    n95_ffp2: "N95/FFP2", kn95_kf94: "KN95", surgical: "Surgical mask",
    asthma: "Asthma", allergic_sinus: "Sinus/Allergy", copd_bronchitis: "COPD", heart_bp: "Heart/BP",
    migraine_smoke: "Smoke trigger", eye_throat_irritation: "Eye/Throat",
  };
  const chips = [];
  if (acc.routine_window && LABELS[acc.routine_window]) chips.push(LABELS[acc.routine_window]);
  if (acc.outdoor_activity && LABELS[acc.outdoor_activity]) chips.push(LABELS[acc.outdoor_activity]);
  for (const s of (acc.sensitivities || []).slice(0, 3)) {
    if (LABELS[s]) chips.push(LABELS[s]);
  }
  if (acc.mask_preference && LABELS[acc.mask_preference]) chips.push(LABELS[acc.mask_preference]);
  chips.push(`Alert ≥ AQI ${acc.alert_aqi || 150}`);

  fill(tagsEl, chips.map((txt) => h("span", { class: "personal-tag", text: txt })));
}

function renderSavedProfiles() {
  const guestBox = byId("guest-sync-hint");
  const authPanel = byId("auth-profiles-panel");
  const chipsEl = byId("saved-profile-chips");
  const examplesWrap = byId("examples-wrap");
  const hintEl = byId("household-hint");
  const buildBtn = byId("build");
  const t = I18N[state.lang] || I18N.en;

  if (examplesWrap) examplesWrap.hidden = Boolean(state.user);
  if (hintEl) {
    hintEl.textContent = state.user
      ? (state.lang === "hi"
        ? "यहाँ बदलाव केवल आज की योजना का प्रीव्यू दिखाते हैं — प्रोफ़ाइल बदलने के लिए Profile डैशबोर्ड खोलें।"
        : "Switch saved profiles above, or tweak below to preview today's plan (your saved Google Sheet profiles stay unchanged).")
      : t.householdHint;
  }
  if (buildBtn && buildBtn.disabled === false) {
    buildBtn.textContent = state.user
      ? (state.lang === "hi" ? "प्रीव्यू योजना बनाएँ" : "Preview plan")
      : t.buildPlan;
  }
  renderSidebarPersonalSummary();

  const heroSw = byId("hero-profile-switcher");
  const heroChips = byId("hero-profile-chips");
  if (heroSw && heroChips) {
    if (!state.user) {
      heroSw.hidden = true;
    } else {
      heroSw.hidden = false;
      if (!state.savedProfiles.length) {
        fill(heroChips, h("a", {
          href: "#profile",
          class: "hero-prof-chip",
          text: "+ Add your first saved location",
        }));
      } else {
        fill(heroChips, state.savedProfiles.map((sp) => {
          const cityShort = (sp.location?.name || "").split(",")[0].trim() || "Saved";
          const isAct = sp.profile_id === state.activeProfileId;
          return h("button", {
            type: "button",
            class: `hero-prof-chip${isAct ? " is-active" : ""}`,
            text: `${sp.label} · ${cityShort}`,
            onclick: () => activateSavedProfile(sp),
          });
        }));
      }
    }
  }

  if (!guestBox || !authPanel) return;

  const savedBox = byId("saved-profiles-box");
  if (!state.user) {
    if (savedBox) savedBox.hidden = false;
    guestBox.hidden = false;
    authPanel.hidden = true;
    return;
  }
  guestBox.hidden = true;
  const hasMsg = Boolean(byId("sheet-msg")?.textContent?.trim());
  authPanel.hidden = !hasMsg;
  if (savedBox) savedBox.hidden = !hasMsg;

  if (chipsEl) {
    if (!state.savedProfiles.length) {
      fill(chipsEl, h("span", { class: "fine", text: "No saved profiles yet. Add places in Profile Dashboard." }));
    } else {
      fill(chipsEl, state.savedProfiles.map((sp) => {
        const cityShort = (sp.location?.name || "").split(",")[0].trim() || "Saved place";
        const isAct = sp.profile_id === state.activeProfileId;
        return h("button", {
          type: "button",
          class: `saved-chip${isAct ? " is-active" : ""}`,
          text: `${sp.label} · ${cityShort}`,
          onclick: () => activateSavedProfile(sp)
        });
      }));
    }
  }
}

function renderAuthUI() {
  const gWrap = byId("google-signin-btn");
  const fallback = byId("auth-signin-fallback");
  const badge = byId("user-badge");
  const avatar = byId("user-avatar");
  const nameEl = byId("user-name");
  const oneClickWrap = byId("one-click-email-wrap");
  const oneClickBtn = byId("one-click-email-btn");
  if (state.user) {
    if (gWrap) gWrap.hidden = true;
    if (fallback) fallback.hidden = true;
    if (badge) badge.hidden = false;
    const displayName = state.account?.display_name || state.user.name || state.user.email;
    if (nameEl) nameEl.textContent = displayName;
    if (avatar) {
      if (state.user.picture) { avatar.src = state.user.picture; avatar.hidden = false; }
      else avatar.hidden = true;
    }
    if (oneClickWrap) oneClickWrap.hidden = !state.user.email;
    if (oneClickBtn && state.user.email) {
      oneClickBtn.textContent = "Email me";
      oneClickBtn.title = `Send detailed report to ${state.user.email}`;
    }
  } else {
    if (badge) badge.hidden = true;
    if (oneClickWrap) oneClickWrap.hidden = true;
    const hasGis = Boolean(state.cfg?.google?.auth_enabled && window.google?.accounts?.id && gWrap?.childElementCount);
    if (gWrap) gWrap.hidden = !hasGis;
    if (fallback) fallback.hidden = hasGis;
  }
  renderSavedProfiles();
  renderProfileDashboard();
}

function chooseInitialSavedProfile() {
  if (!state.savedProfiles.length) return null;
  try {
    const rememberedId = localStorage.getItem("saans_active_profile_id");
    if (rememberedId) {
      const remembered = state.savedProfiles.find((sp) => sp.profile_id === rememberedId);
      if (remembered) return remembered;
    }
  } catch { /* ignore */ }
  const homeCity = (state.account?.home_city || "").trim().toLowerCase();
  if (homeCity) {
    const byHome = state.savedProfiles.find((sp) =>
      (sp.location?.name || "").toLowerCase().includes(homeCity) ||
      (sp.label || "").trim().toLowerCase() === homeCity
    );
    if (byHome) return byHome;
  }
  return state.savedProfiles[0];
}

function activateSavedProfile(sp) {
  if (!sp) return;
  const t = I18N[state.lang] || I18N.en;
  state.activeProfileId = sp.profile_id;
  try { localStorage.setItem("saans_active_profile_id", sp.profile_id); } catch { /* ignore */ }
  state.userPickedLoc = true;
  state.personal = true;
  const locName = sp.location?.name || sp.label;
  state.loc = { lat: sp.location.lat, lon: sp.location.lon, name: locName };
  state.autoMatchedLocKey = `${sp.location.city_id || locName}|${Math.round(sp.location.lat * 100)}|${Math.round(sp.location.lon * 100)}`;
  writeProfileFromServer(sp.profile);
  syncLocationUI(locName);
  renderSavedProfiles();
  load({ ai: true, refresh: true, message: `${t.updating} (${sp.label})` });
}

function maybeApplyProfileForLocation(loc, air, forceApply = false) {
  if (!state.user) return;
  const locKey = `${air?.location?.city_id || loc?.name || ""}|${Math.round((loc?.lat || 0) * 100)}|${Math.round((loc?.lon || 0) * 100)}`;
  if (!forceApply && locKey === state.autoMatchedLocKey) return;
  state.autoMatchedLocKey = locKey;
  const match = findMatchingProfile(loc, air);
  if (match) {
    state.activeProfileId = match.profile_id;
    writeProfileFromServer(match.profile);
    renderSavedProfiles();
    if (!state.personal || forceApply) {
      state.personal = true;
      load({ ai: true, refresh: false, message: `Applying your '${match.label}' profile…` });
    }
  } else {
    state.activeProfileId = null;
    renderSavedProfiles();
    if (forceApply) {
      load({ ai: true, refresh: false, message: "Loading your personalized plan…" });
    }
  }
}

function setSheetMsg(text, ok = true) {
  const el = byId("sheet-msg");
  const panel = byId("auth-profiles-panel");
  const savedBox = byId("saved-profiles-box");
  if (state.user) {
    const hasMsg = Boolean(text && text.trim());
    if (panel) panel.hidden = !hasMsg;
    if (savedBox) savedBox.hidden = !hasMsg;
  } else if (savedBox) {
    savedBox.hidden = false;
  }
  if (!el) return;
  el.textContent = text;
  el.className = `fine sheet-msg ${text ? (ok ? "is-ok" : "is-err") : ""}`;
}

function setStatusMsg(id, text, ok = true) {
  const el = byId(id);
  if (!el) return;
  el.textContent = text;
  el.className = `fine sheet-msg ${text ? (ok ? "is-ok" : "is-err") : ""}`;
}

function setDashLocation(loc) {
  state.dashLoc = loc ? { ...loc } : null;
  const inp = byId("dash-loc-search");
  const badge = byId("dash-loc-selected");
  if (inp && loc?.name && document.activeElement !== inp) inp.value = loc.name;
  if (badge) {
    badge.textContent = loc?.name
      ? `Selected: ${loc.name}${loc.lat != null ? ` (${Number(loc.lat).toFixed(2)}, ${Number(loc.lon).toFixed(2)})` : ""}`
      : "No location selected yet — search a city or click 'Use current'.";
  }
}

function readDashProfile() {
  const n = (id, d) => { const el = byId(id); if (!el) return d; const v = el.value.trim(); return v === "" ? d : Number(v); };
  const val = (id) => (byId(id)?.value || "").trim();
  return {
    members: $$('input[name="dash-members"]:checked').map((i) => i.value),
    commute: { mode: byId("dash-commute-mode")?.value || "car", km: n("dash-commute-km", 0), days: n("dash-commute-days", 0) },
    home: { room_sqft: n("dash-home-sqft", 160), ceiling_ft: n("dash-home-ceil", 9), purifier_cadr_cfm: n("dash-home-cadr", 0) },
    environment: {
      place_type: val("dash-env-place"),
      road_proximity: val("dash-env-road"),
      floor_level: val("dash-env-floor"),
      ventilation_type: val("dash-env-vent"),
      location_notes: val("dash-env-notes"),
    },
    lang: state.lang,
  };
}

function writeDashProfile(p) {
  const setVal = (id, v) => { const el = byId(id); if (el) el.value = v; };
  const members = p?.members || [];
  $$('input[name="dash-members"]').forEach((i) => { i.checked = members.includes(i.value); });
  setVal("dash-commute-mode", p?.commute?.mode || p?.mode || "car");
  setVal("dash-commute-km", p?.commute?.km ?? p?.km ?? 10);
  setVal("dash-commute-days", p?.commute?.days ?? p?.days ?? 5);
  setVal("dash-home-sqft", p?.home?.room_sqft ?? p?.sqft ?? 160);
  setVal("dash-home-ceil", p?.home?.ceiling_ft ?? p?.ceil ?? 9);
  setVal("dash-home-cadr", p?.home?.purifier_cadr_cfm ?? p?.cadr ?? 0);
  const env = p?.environment || {};
  setVal("dash-env-place", env.place_type || "");
  setVal("dash-env-road", env.road_proximity || "");
  setVal("dash-env-floor", env.floor_level || "");
  setVal("dash-env-vent", env.ventilation_type || "");
  setVal("dash-env-notes", env.location_notes || "");
  syncCommute("dash-commute-mode", "dash-commute-km", "dash-commute-days");
}

function startNewDashboardProfile() {
  state.dashEditId = null;
  const titleEl = byId("dash-form-title");
  const lblEl = byId("dash-label");
  const delBtn = byId("dash-del-btn");
  const errEl = byId("dash-form-error");
  if (titleEl) titleEl.textContent = "Add location profile";
  if (delBtn) delBtn.hidden = true;
  if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
  const fallbackLoc = state.loc ? { ...state.loc } : { city: "delhi", name: "Delhi", lat: 28.6139, lon: 77.2090 };
  setDashLocation(fallbackLoc);
  if (lblEl) {
    lblEl.value = "";
  }
  writeDashProfile(readProfile());
}

function editDashboardProfile(sp) {
  if (!sp) return;
  state.dashEditId = sp.profile_id;
  const titleEl = byId("dash-form-title");
  const lblEl = byId("dash-label");
  const delBtn = byId("dash-del-btn");
  const errEl = byId("dash-form-error");
  if (titleEl) titleEl.textContent = `Edit '${sp.label}' profile`;
  if (lblEl) lblEl.value = sp.label || "";
  if (delBtn) delBtn.hidden = false;
  if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
  setDashLocation(sp.location);
  writeDashProfile(sp.profile);
  setStatusMsg("dash-msg", "", true);
  byId("dash-profile-panel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderAccountForm() {
  const acc = state.account || {};
  const setVal = (id, v) => { const el = byId(id); if (el) el.value = v; };
  setVal("acc-display-name", acc.display_name || state.user?.name || "");
  setVal("acc-phone", acc.phone || "");
  setVal("acc-home-city", acc.home_city || "");
  setVal("acc-alert-aqi", acc.alert_aqi ?? 150);
  setVal("acc-health-notes", acc.health_notes || "");
  setVal("acc-age-group", acc.age_group || "");
  setVal("acc-occupation", acc.occupation || "");
  setVal("acc-routine-window", acc.routine_window || "");
  setVal("acc-outdoor-activity", acc.outdoor_activity || "");
  setVal("acc-mask-preference", acc.mask_preference || "");
  const sens = acc.sensitivities || [];
  $$('input[name="acc-sensitivities"]').forEach((inp) => { inp.checked = sens.includes(inp.value); });
}

function getEmailRulesList() {
  const acc = state.account || {};
  if (Array.isArray(acc.email_rules) && acc.email_rules.length) {
    return acc.email_rules.map((r) => ({ ...r }));
  }
  if (acc.email_auto_enabled) {
    return [{
      rule_id: "rule-default",
      label: "Automated air brief",
      enabled: true,
      condition: acc.email_condition || "aqi_above",
      schedule_time: acc.email_schedule_time || "07:30",
      interval_hours: Number(acc.email_interval_hours || 6),
      location_id: acc.email_location_id || "",
      alert_aqi: Number(acc.alert_aqi || 150),
      last_sent_at: acc.email_last_sent_at || "",
    }];
  }
  return [];
}

function populateTimerLocationSelect(selectedId = "") {
  const locEl = byId("timer-location");
  if (!locEl) return;
  const opts = [h("option", { value: "", text: "Home city / active profile" })];
  for (const sp of state.savedProfiles || []) {
    const cShort = (sp.location?.name || "").split(",")[0].trim();
    opts.push(h("option", { value: sp.profile_id, text: `${sp.label}${cShort ? " · " + cShort : ""}` }));
  }
  fill(locEl, opts);
  locEl.value = selectedId || "";
}

function startNewTimerRule() {
  state.timerEditId = null;
  const acc = state.account || {};
  if (byId("timer-enabled")) byId("timer-enabled").checked = true;
  if (byId("timer-label")) byId("timer-label").value = "";
  if (byId("timer-condition")) byId("timer-condition").value = "aqi_above";
  if (byId("timer-aqi")) byId("timer-aqi").value = String(acc.alert_aqi ?? 150);
  if (byId("timer-time")) byId("timer-time").value = "07:30";
  if (byId("timer-interval")) byId("timer-interval").value = "6";
  populateTimerLocationSelect("");
  const saveBtn = byId("save-timer-btn");
  if (saveBtn) saveBtn.textContent = "Save email rule";
  syncMailTimerFields();
}

function editTimerRule(rl) {
  if (!rl) return;
  state.timerEditId = rl.rule_id;
  if (byId("timer-enabled")) byId("timer-enabled").checked = Boolean(rl.enabled);
  if (byId("timer-label")) byId("timer-label").value = rl.label || "";
  if (byId("timer-condition")) byId("timer-condition").value = rl.condition || "aqi_above";
  if (byId("timer-aqi")) byId("timer-aqi").value = String(rl.alert_aqi ?? state.account?.alert_aqi ?? 150);
  if (byId("timer-time")) byId("timer-time").value = rl.schedule_time || "07:30";
  if (byId("timer-interval")) byId("timer-interval").value = String(rl.interval_hours || 6);
  populateTimerLocationSelect(rl.location_id || "");
  const saveBtn = byId("save-timer-btn");
  if (saveBtn) saveBtn.textContent = "Update email rule";
  setStatusMsg("timer-msg", `Editing '${rl.label || "email rule"}'.`, true);
  syncMailTimerFields();
  byId("mail-timer-panel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function saveEmailRulesArray(nextRules, toastMsg = "Automated email rules updated.") {
  if (!state.user) return;
  const accPrev = state.account || {};
  const primary = nextRules.find((r) => r.enabled) || nextRules[0] || null;
  const payload = {
    ...accPrev,
    email_rules: nextRules,
    email_auto_enabled: nextRules.some((r) => Boolean(r.enabled)),
    email_condition: primary ? primary.condition : (accPrev.email_condition || "aqi_above"),
    email_schedule_time: primary ? primary.schedule_time : (accPrev.email_schedule_time || "07:30"),
    email_interval_hours: primary ? primary.interval_hours : (accPrev.email_interval_hours || 6),
    email_location_id: primary ? primary.location_id : (accPrev.email_location_id || ""),
  };
  const res = await post("/api/account", payload);
  state.account = res.account || payload;
  renderMailTimerForm();
  showToast(toastMsg, "on", 2500);
}

async function toggleTimerRule(ruleId) {
  const rules = getEmailRulesList();
  const idx = rules.findIndex((r) => r.rule_id === ruleId);
  if (idx < 0) return;
  rules[idx].enabled = !rules[idx].enabled;
  const verb = rules[idx].enabled ? "enabled" : "paused";
  try {
    await saveEmailRulesArray(rules, `Rule '${rules[idx].label || "Email alert"}' ${verb}.`);
  } catch (err) {
    showToast(err.message || "Could not update email rule.", "off", 3400);
  }
}

async function deleteTimerRule(ruleId, label) {
  const target = label || "this email rule";
  const ok = await confirmDelete(target, "email rule");
  if (!ok) return;
  const rules = getEmailRulesList().filter((r) => r.rule_id !== ruleId);
  if (state.timerEditId === ruleId) state.timerEditId = null;
  try {
    await saveEmailRulesArray(rules, `Deleted '${target}' rule.`);
    setStatusMsg("timer-msg", `Deleted '${target}' rule.`, true);
  } catch (err) {
    setStatusMsg("timer-msg", err.message || "Could not delete email rule.", false);
    showToast(err.message || "Could not delete email rule.", "off", 3400);
  }
}

function renderTimerRulesCards() {
  const rules = getEmailRulesList();
  const countEl = byId("timer-count");
  const cardsEl = byId("timer-cards");
  const activeCount = rules.filter((r) => r.enabled).length;
  if (countEl) countEl.textContent = rules.length ? `${rules.length} saved · ${activeCount} active` : "0 saved";
  if (!cardsEl) return;

  if (!rules.length) {
    fill(cardsEl, h("div", { class: "panel saved-card" },
      h("p", { class: "hint", text: "No automated email rules set yet. Configure a rule above and click Save email rule." })));
    return;
  }

  const condLabels = {
    aqi_above: (r) => `When AQI ≥ ${r.alert_aqi ?? 150}`,
    daily_time: (r) => `Daily at ${r.schedule_time || "07:30"} IST`,
    both: (r) => `Daily ${r.schedule_time || "07:30"} + AQI ≥ ${r.alert_aqi ?? 150}`,
    interval_hours: (r) => `Every ${r.interval_hours || 6} hour${Number(r.interval_hours) === 1 ? "" : "s"}`,
  };

  fill(cardsEl, rules.map((rl) => {
    const condDesc = (condLabels[rl.condition] || condLabels.aqi_above)(rl);
    const sp = (state.savedProfiles || []).find((p) => p.profile_id === rl.location_id);
    const locName = sp ? `${sp.label} (${(sp.location?.name || "").split(",")[0].trim() || "Saved"})` : (state.account?.home_city || "Home city / active profile");
    const lastStr = rl.last_sent_at ? fmtTime(rl.last_sent_at) : "Not sent yet";
    return h("article", { class: `saved-card${rl.enabled ? " is-active" : ""}` },
      h("div", { class: "saved-card-top" },
        h("div", {},
          h("h3", { class: "saved-card-title", text: rl.label || condDesc }),
          h("div", { class: "saved-card-loc", text: condDesc })
        ),
        h("span", { class: `profile-sync-badge${rl.enabled ? "" : " is-paused"}`, text: rl.enabled ? "Active" : "Paused" })
      ),
      h("div", { class: "saved-card-meta" },
        h("div", { text: `Monitor: ${locName}` }),
        (rl.condition === "aqi_above" || rl.condition === "both") ? h("div", { text: `Threshold: AQI ≥ ${rl.alert_aqi ?? 150}` }) : "",
        h("div", { text: `Last sent: ${lastStr}` })
      ),
      h("div", { class: "saved-card-actions" },
        h("button", {
          type: "button",
          class: "btn-quiet",
          text: rl.enabled ? "Pause" : "Enable",
          onclick: () => toggleTimerRule(rl.rule_id),
        }),
        h("button", {
          type: "button",
          class: "btn-quiet",
          text: "Edit",
          onclick: () => editTimerRule(rl),
        }),
        h("button", {
          type: "button",
          class: "btn-quiet saved-del-btn",
          text: "Delete",
          onclick: () => deleteTimerRule(rl.rule_id, rl.label || condDesc),
        })
      )
    );
  }));
}

function renderMailTimerForm() {
  const acc = state.account || {};
  const rules = getEmailRulesList();
  const lastEl = byId("timer-last-sent");
  const smtpNote = byId("timer-smtp-note");

  const editingRule = state.timerEditId ? rules.find((r) => r.rule_id === state.timerEditId) : null;
  if (editingRule) {
    if (byId("timer-enabled")) byId("timer-enabled").checked = Boolean(editingRule.enabled);
    if (byId("timer-label")) byId("timer-label").value = editingRule.label || "";
    if (byId("timer-condition")) byId("timer-condition").value = editingRule.condition || "aqi_above";
    if (byId("timer-aqi")) byId("timer-aqi").value = String(editingRule.alert_aqi ?? acc.alert_aqi ?? 150);
    if (byId("timer-time")) byId("timer-time").value = editingRule.schedule_time || "07:30";
    if (byId("timer-interval")) byId("timer-interval").value = String(editingRule.interval_hours || 6);
    populateTimerLocationSelect(editingRule.location_id || "");
    if (byId("save-timer-btn")) byId("save-timer-btn").textContent = "Update email rule";
  } else {
    state.timerEditId = null;
    if (byId("timer-enabled")) byId("timer-enabled").checked = true;
    if (byId("timer-label")) byId("timer-label").value = "";
    if (byId("timer-condition")) byId("timer-condition").value = "aqi_above";
    if (byId("timer-aqi")) byId("timer-aqi").value = String(acc.alert_aqi ?? 150);
    if (byId("timer-time")) byId("timer-time").value = "07:30";
    if (byId("timer-interval")) byId("timer-interval").value = "6";
    populateTimerLocationSelect("");
    if (byId("save-timer-btn")) byId("save-timer-btn").textContent = "Save email rule";
  }

  if (lastEl) {
    lastEl.textContent = acc.email_last_sent_at ? `Last auto-sent: ${fmtTime(acc.email_last_sent_at)}` : "";
  }
  if (smtpNote) {
    const hasSmtp = Boolean(state.cfg?.services?.smtp);
    smtpNote.hidden = hasSmtp;
    if (!hasSmtp) {
      smtpNote.textContent = "Note: Direct auto-email requires SMTP settings (SMTP_HOST, SMTP_USER, SMTP_PASS) in .env.";
    }
  }
  syncMailTimerFields();
  renderTimerRulesCards();
}

function syncMailTimerFields() {
  const cond = byId("timer-condition")?.value || "aqi_above";
  const aqiWrap = byId("timer-aqi-wrap");
  const timeWrap = byId("timer-time-wrap");
  const intWrap = byId("timer-interval-wrap");
  if (aqiWrap) aqiWrap.hidden = !(cond === "aqi_above" || cond === "both");
  if (timeWrap) timeWrap.hidden = !(cond === "daily_time" || cond === "both");
  if (intWrap) intWrap.hidden = cond !== "interval_hours";
}

function renderProfileDashboard() {
  const guestCard = byId("profile-guest-card");
  const authContent = byId("profile-auth-content");
  if (!guestCard || !authContent) return;

  if (!state.user) {
    guestCard.hidden = false;
    authContent.hidden = true;
    const pgWrap = byId("profile-google-signin");
    const pgFallback = byId("profile-signin-fallback");
    const hasGis = Boolean(state.cfg?.google?.auth_enabled && window.google?.accounts?.id && pgWrap?.childElementCount);
    if (pgWrap) pgWrap.hidden = !hasGis;
    if (pgFallback) pgFallback.hidden = hasGis;
    return;
  }

  guestCard.hidden = true;
  authContent.hidden = false;
  const displayName = state.account?.display_name || state.user.name || state.user.email;
  const profName = byId("prof-name");
  const profEmail = byId("prof-email");
  const profAvatar = byId("prof-avatar");
  if (profName) profName.textContent = displayName;
  if (profEmail) profEmail.textContent = state.user.email || "";
  if (profAvatar) {
    if (state.user.picture) { profAvatar.src = state.user.picture; profAvatar.hidden = false; }
    else profAvatar.hidden = true;
  }

  renderAccountForm();
  renderMailTimerForm();

  const countEl = byId("prof-count");
  const cardsEl = byId("prof-cards");
  if (countEl) countEl.textContent = `${state.savedProfiles.length} saved`;
  if (cardsEl) {
    if (!state.savedProfiles.length) {
      fill(cardsEl, h("div", { class: "panel saved-card" },
        h("p", { class: "hint", text: "No location profiles saved yet. Use the 'Add location profile' form above to create Home, Office, or Parents' profiles." })));
    } else {
      fill(cardsEl, state.savedProfiles.map((sp) => {
        const isAct = sp.profile_id === state.activeProfileId;
        const members = (sp.profile?.members || []).length ? sp.profile.members.join(", ") : "Standard household";
        const cm = sp.profile?.commute || {};
        const hm = sp.profile?.home || {};
        const env = sp.profile?.environment || {};
        const envParts = [env.place_type, env.road_proximity, env.ventilation_type].filter(Boolean).map((x) => x.replace(/_/g, " "));
        const commuteStr = cm.mode === "wfh" ? "Works from home" : `${cm.mode || "car"} · ${cm.km ?? 0} km × ${cm.days ?? 0} d/wk`;
        const homeStr = `${hm.room_sqft ?? 160} sq ft · CADR ${hm.purifier_cadr_cfm ?? 0} CFM`;
        return h("article", { class: `saved-card${isAct ? " is-active" : ""}` },
          h("div", { class: "saved-card-top" },
            h("div", {},
              h("h3", { class: "saved-card-title", text: sp.label }),
              h("div", { class: "saved-card-loc", text: sp.location?.name || "Saved location" })
            ),
            isAct ? h("span", { class: "profile-sync-badge", text: "Active" }) : ""
          ),
          h("div", { class: "saved-card-meta" },
            h("div", { text: `Care: ${members}` }),
            h("div", { text: `Commute: ${commuteStr}` }),
            h("div", { text: `Room: ${homeStr}` }),
            envParts.length ? h("div", { text: `Env: ${envParts.join(" · ")}` }) : ""
          ),
          h("div", { class: "saved-card-actions" },
            h("button", {
              type: "button",
              class: "btn-quiet",
              text: "Use on My air",
              onclick: () => {
                activateSavedProfile(sp);
                location.hash = "#air";
              }
            }),
            h("button", {
              type: "button",
              class: "btn-quiet",
              text: "Edit",
              onclick: () => editDashboardProfile(sp)
            }),
            h("button", {
              type: "button",
              class: "btn-quiet saved-del-btn",
              text: "Delete",
              onclick: () => deleteProfileById(sp.profile_id, sp.label)
            })
          )
        );
      }));
    }
  }
}

function confirmDelete(label, kind = "location") {
  const modal = byId("confirm-modal");
  const titleEl = byId("confirm-title");
  const bodyEl = byId("confirm-body");
  const cancelBtn = byId("confirm-cancel");
  const okBtn = byId("confirm-ok");
  const isRule = kind === "email rule";
  const safeLabel = label || (isRule ? "this email rule" : "this location");
  if (!modal || !okBtn || !cancelBtn) {
    return Promise.resolve(window.confirm(`Delete '${safeLabel}' ${isRule ? "email rule" : "location profile"}?`));
  }
  if (titleEl) titleEl.textContent = isRule ? `Delete '${safeLabel}' rule?` : `Delete '${safeLabel}' location?`;
  if (bodyEl) {
    bodyEl.textContent = isRule
      ? `Are you sure you want to delete "${safeLabel}" from your automated email rules? This action cannot be undone.`
      : `Are you sure you want to delete "${safeLabel}" from your saved locations? This action cannot be undone.`;
  }
  modal.hidden = false;
  okBtn.focus();

  return new Promise((resolve) => {
    const cleanup = (ans) => {
      modal.hidden = true;
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onEsc);
      resolve(ans);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => { if (e.target === modal) cleanup(false); };
    const onEsc = (e) => { if (e.key === "Escape") cleanup(false); };
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onEsc);
  });
}

async function deleteProfileById(profileId, label) {
  if (!profileId || !state.user) return;
  const sp = state.savedProfiles.find((p) => p.profile_id === profileId);
  const targetLabel = label || sp?.label || "this location";
  const confirmed = await confirmDelete(targetLabel);
  if (!confirmed) return;

  try {
    const res = await del(`/api/profiles/${encodeURIComponent(profileId)}`);
    state.savedProfiles = res.profiles || [];
    if (state.activeProfileId === profileId) {
      state.activeProfileId = null;
    }
    if (state.dashEditId === profileId) {
      startNewDashboardProfile();
    }
    renderSavedProfiles();
    renderProfileDashboard();
    setSheetMsg("Saved location deleted.", true);
    setStatusMsg("dash-msg", `Deleted '${targetLabel}'.`, true);
    showToast(`Deleted '${targetLabel}' location.`, "info", 2400);
  } catch (err) {
    setSheetMsg(err.message || "Could not delete profile.", false);
    setStatusMsg("dash-msg", err.message || "Could not delete profile.", false);
    showToast(err.message || "Could not delete profile.", "off", 3500);
  }
}

async function saveDashboardProfileToSheet(openOnAir = false) {
  if (!state.user) return;
  const err = validateForm("dash-profile-form");
  const box = byId("dash-form-error");
  if (box) { box.hidden = !err; box.textContent = err; }
  if (err) return;
  const targetLoc = state.dashLoc || state.loc;
  if (!targetLoc) {
    setStatusMsg("dash-msg", "Please pick a location for this profile first.", false);
    return;
  }
  const label = (byId("dash-label")?.value || "").trim() || (targetLoc.name || "Home").split(",")[0].trim();
  const btn = byId("dash-save-btn");
  if (btn) btn.disabled = true;
  setStatusMsg("dash-msg", "Saving to Google Sheet…", true);
  try {
    const res = await post("/api/profiles", {
      profile_id: state.dashEditId || null,
      label,
      location: targetLoc,
      profile: readDashProfile(),
    });
    state.savedProfiles = res.profiles || [];
    const saved = res.saved;
    state.dashEditId = saved?.profile_id || null;
    if (saved) {
      editDashboardProfile(saved);
    }
    renderSavedProfiles();
    renderProfileDashboard();
    setStatusMsg("dash-msg", `Saved '${saved.label}' to Google Sheet.`, true);
    showToast(`Saved '${saved.label}' profile to Google Sheet.`, "on", 2600);
    if (openOnAir && saved) {
      activateSavedProfile(saved);
      location.hash = "#air";
    }
  } catch (e) {
    setStatusMsg("dash-msg", e.message || "Could not save profile.", false);
    showToast(e.message || "Could not save profile to Google Sheet.", "off", 3600);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderAiNote() {
  const ai = state.ai || {};
  let t;
  if (ai.used) t = `Personalized wording by Gemini (${ai.model}) in ${LANG_NAMES[ai.lang] || "English"}. Every number comes from Saans's rule engine.`;
  else if (ai.reason === "skipped") t = state.user ? "Signed in: switch saved locations in the sidebar, or open Profile Dashboard to manage your details." : "General plan shown for guests. Sign in with Google or adjust Household below.";
  else if (ai.reason === "no_key") t = "Gemini isn't configured on this server, so the plan uses Saans's built-in rules.";
  else t = "Gemini didn't respond, so this plan uses Saans's built-in rules. Press Build my plan to retry.";
  byId("ai-note").textContent = t;
}

const GLYPH = { go: "✓", limit: "!", avoid: "✕" };
function renderVerdicts(plan) {
  const t = I18N[state.lang] || I18N.en;
  fill(byId("verdicts"), plan.verdicts.map((v) => {
    const label = t.verdictLabels?.[v.id] || v.label;
    const statusText = t.status?.[v.status] || cap(v.status);
    const whyEl = v.why
      ? h("details", { class: "verdict-why", open: true },
          h("summary", { text: t.whyLabel || "Why?" }),
          h("p", { class: "why", text: v.why }))
      : null;
    return h("li", {},
      h("span", { class: `status ${v.status}` }, h("span", { "aria-hidden": "true", text: GLYPH[v.status] + " " }), statusText),
      h("div", {}, h("h3", { text: label }), h("p", { text: v.detail }), ...(whyEl ? [whyEl] : [])));
  }));
  fill(byId("watch"), plan.watch_out.map((w) => h("li", { text: w })));
}

function renderForecastSection(air, plan) {
  const bw = plan.best_window;
  const t = I18N[state.lang] || I18N.en;
  fill(byId("best"), bw
    ? [h("strong", { text: `${t.cleanestWindow}: ${bw.label}${bw.tomorrow ? " tomorrow" : ""}` }), `, around AQI ${bw.aqi} (${bw.category}). Best slot for exercise and for airing the house.`]
    : t.noCleanerWindow);
  const readout = byId("readout");
  readout.textContent = t.hoverDetails || "Hover or tap a bar for details.";
  let active = null;

  let tooltip = document.getElementById("forecast-float-tip");
  if (!tooltip) {
    tooltip = document.createElement("div");
    tooltip.id = "forecast-float-tip";
    tooltip.className = "forecast-tooltip";
    document.body.appendChild(tooltip);
  }
  const forecastHost = byId("forecast");
  let tipTimer = null;
  const hideTooltip = () => {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    tooltip.classList.remove("visible");
  };
  if (!forecastHost.dataset.tipBound) {
    forecastHost.dataset.tipBound = "1";
    forecastHost.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || !tooltip.classList.contains("visible")) return;
      tooltip.style.left = `${Math.max(8, Math.min(e.clientX + 14, window.innerWidth - tooltip.offsetWidth - 10))}px`;
      tooltip.style.top = `${Math.max(8, e.clientY - 46)}px`;
    });
    forecastHost.addEventListener("pointerleave", hideTooltip);
    window.addEventListener("scroll", hideTooltip, { passive: true });
    window.addEventListener("touchmove", hideTooltip, { passive: true });
    document.addEventListener("pointerdown", (e) => {
      if (!forecastHost.contains(e.target)) hideTooltip();
    }, { passive: true });
  }

  renderForecast(forecastHost, air.hourly, bw, (text, bar) => {
    readout.textContent = text;
    active?.classList.remove("active"); active = bar; bar.classList.add("active");
    tooltip.textContent = text;
    tooltip.classList.add("visible");
    const rect = bar.getBoundingClientRect();
    if (rect) {
      tooltip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - tooltip.offsetWidth - 10))}px`;
      tooltip.style.top = `${Math.max(8, rect.top - 48)}px`;
    }
    if (tipTimer) clearTimeout(tipTimer);
    if (window.matchMedia("(pointer: coarse)").matches) {
      tipTimer = setTimeout(hideTooltip, 2200);
    }
  });
  renderLegend(byId("legend"));
  renderTable(byId("forecast-table"), air.hourly);
}

function renderDaily(plan) {
  fill(byId("daily"), plan.daily.map((d) => h("article", { class: `slot lv-${d.level}` },
    h("h3", { text: cap(d.slot) }),
    h("p", { class: "win-t", text: d.window }),
    h("span", { class: "chip", text: `AQI ${d.aqi}, ${d.category}` }),
    h("p", { class: "action", text: d.action }),
    h("p", { class: "why", text: d.why }))));
}

function renderIndoor(plan) {
  fill(byId("tips"), plan.indoor.tips.map((t) => h("li", {}, h("b", { text: t.tip }), h("p", { class: "why", text: t.why }))));
  renderSizer(byId("sizer"), readProfile().home);
}

function renderSizer(host, home) {
  const t = I18N[state.lang] || I18N.en;
  const field = (id, label, val, min, max, step) => h("label", { class: "field" }, h("span", { text: label }),
    h("input", { id, type: "number", value: val, min, max, step, inputmode: "decimal" }));
  const fillBar = h("div", { class: "meter-fill" });
  const mark = h("div", { class: "meter-mark" }, h("span", { text: "target 5" }));
  const meter = h("div", { class: "meter", role: "img", "aria-label": "Air changes per hour compared with the target of 5" }, fillBar, mark);
  mark.style.left = `${(5 / 8) * 100}%`;
  const out = h("p", { class: "sizer-out", "aria-live": "polite" });
  fill(host, h("h3", { text: t.purifierCheck }),
    h("div", { class: "sizer-in" },
      field("sz-sqft", t.roomSqFt || "Room (sq ft)", home.room_sqft ?? 160, 40, 2000, 10),
      field("sz-ceil", t.ceilingFt || "Ceiling (ft)", home.ceiling_ft ?? 9, 7, 16, 0.5),
      field("sz-cadr", t.yourCadr || "Your CADR (CFM)", home.purifier_cadr_cfm ?? 0, 0, 1200, 10)),
    meter, out);
  const update = () => {
    const v = (id) => Math.max(Number(byId(id).value) || 0, 0);
    const volCuFt = v("sz-sqft") * v("sz-ceil"), cadrCfm = v("sz-cadr");
    if (volCuFt <= 0) { out.textContent = "Enter the room size in sq ft to see what you need."; return; }
    const needCfm = Math.ceil(((volCuFt * 5) / 60) / 5) * 5;
    const ach = (cadrCfm * 60) / volCuFt;
    fillBar.style.width = `${Math.min(ach / 8, 1) * 100}%`;
    fillBar.className = `meter-fill lv-${cadrCfm === 0 ? 4 : ach >= 5 ? 0 : ach >= 3 ? 2 : 4}`;
    out.textContent = cadrCfm === 0
      ? `A ${volCuFt.toFixed(0)} cu ft room needs a purifier of about ${needCfm} CFM (cu ft/min) CADR to reach 5 air changes per hour.`
      : ach >= 5 ? `Strong: your purifier gives about ${ach.toFixed(1)} air changes per hour in this ${volCuFt.toFixed(0)} cu ft room.`
      : `${ach >= 3 ? "Okay" : "Undersized"}: about ${ach.toFixed(1)} air changes per hour. Aim for 5, which means roughly ${needCfm} CFM for this ${volCuFt.toFixed(0)} cu ft room.`;
  };
  $$("input", host).forEach((i) => i.addEventListener("input", update));
  update();
}

function renderSustain(plan) {
  const c = plan.sustainable.commute;
  const rows = [];
  if (c.applicable) {
    const top = Math.max(c.weekly_kg, 0.1);
    const bar = (label, kg, extra, now) => h("div", { class: `cbar${now ? " now" : ""}` },
      h("span", { class: "lab", text: label }),
      h("div", { class: "track", "aria-hidden": "true" }, Object.assign(h("div", { class: "fill" }), {})),
      h("span", { class: "val", text: `${kg} kg${extra}` }));
    rows.push(h("h3", { text: "Your weekly commute emissions" }));
    const now = bar(`${c.label} (now)`, c.weekly_kg, "", true);
    now.querySelector(".fill").style.width = "100%";
    rows.push(now);
    c.alternatives.forEach((a) => {
      const r = bar(a.label, a.weekly_kg, ` (−${a.saved_pct}%)`, false);
      r.querySelector(".fill").style.width = `${Math.max((a.weekly_kg / top) * 100, 1)}%`;
      rows.push(r);
    });
  } else {
    rows.push(h("p", { class: "why", text: "No commute entered. Add a distance and days per week in your household details to see how much CO₂ each alternative would save." }));
  }
  fill(byId("commute-bars"), rows);
  fill(byId("swaps"), plan.sustainable.swaps.map((s) => h("li", {}, h("b", { text: s.title }), h("span", { class: "impact", text: s.impact }), h("p", { class: "why", text: s.why }))));
  byId("co2-note").textContent = plan.sustainable.note + " Figures are kg of CO₂ per week for your round trips.";
}

function renderTrail(air, plan) {
  const rows = air.attempts.map((a) => h("li", {},
    h("span", { class: "st", text: PROVIDERS[a.provider] || a.provider }),
    h("span", { class: a.ok ? "ok" : "bad", text: a.ok ? "answered" : `not used: ${a.reason}` })));
  rows.push(h("li", {}, h("span", { class: "st", text: "Current reading" }),
    h("span", { text: `${air.source.name}, observed ${fmtTime(air.source.observed_at)}.` })));
  if (air.bias_factor) rows.push(h("li", {}, h("span", { class: "st", text: "Forecast" }),
    h("span", { text: `Model forecast scaled by ×${air.bias_factor} to match what live monitors read right now.` })));
  else rows.push(h("li", {}, h("span", { class: "st", text: "Forecast" }), h("span", { text: "Raw CAMS model output." })));
  const w = air.weather;
  if (w) rows.push(h("li", {}, h("span", { class: "st", text: "Weather" }),
    h("span", { text: `${num(w.temp_c)} °C, humidity ${num(w.humidity)}%, wind ${num(w.wind_kmh)} km/h.` })));
  fill(byId("trail"), rows);
  byId("disclaimer").textContent = plan.disclaimer;
}

/* ------------------------------------------------------------------ chat */
function addMsg(q) {
  const emptyHint = byId("chat-empty-hint");
  if (emptyHint) emptyHint.hidden = true;
  const a = h("p", { class: "a muted", text: "Thinking…" });
  const li = h("li", {}, h("p", { class: "q", text: q }), a);
  byId("thread").append(li);
  const body = $(".chat-drawer-body");
  if (body) body.scrollTop = body.scrollHeight;
  return a;
}
function typeReply(el, text) {
  const full = String(text || "");
  el.className = "a is-typing";
  el.textContent = "";
  const body = $(".chat-drawer-body");
  const total = full.length;
  if (!total) {
    el.className = "a";
    return;
  }
  const step = Math.max(1, Math.ceil(total / 75));
  let idx = 0;
  const tick = () => {
    idx = Math.min(total, idx + step);
    el.textContent = full.slice(0, idx);
    if (body) body.scrollTop = body.scrollHeight;
    if (idx < total) {
      setTimeout(tick, 18);
    } else {
      el.className = "a";
    }
  };
  setTimeout(tick, 18);
}
async function ask(q) {
  q = q.trim();
  if (!q || !state.plan) return;
  const drawer = byId("chat-drawer");
  const fab = byId("chat-fab");
  if (drawer && drawer.hidden) {
    drawer.hidden = false;
    fab?.setAttribute("aria-expanded", "true");
  }
  const a = addMsg(q), send = byId("chat-send");
  send.disabled = true; byId("chat-q").value = "";
  try {
    const r = await post("/api/chat", { location: state.loc, profile: readProfile(), question: q });
    if (r.answer) {
      typeReply(a, r.answer);
    } else {
      typeReply(a, r.detail || (I18N[state.lang]?.geminiFailed || I18N.en.geminiFailed));
    }
  } catch (e) {
    typeReply(a, e.message || "Could not get an answer right now.");
  } finally {
    send.disabled = false;
  }
}

/* ------------------------------------------------------------------ India board + about */
let boardRows = [], boardAsc = false, boardAt = 0, boardPrev = {};
async function loadBoard(force = true) {
  if (!force && Date.now() - boardAt < AUTO_REFRESH_MS && boardRows.length) return;
  byId("board-error").hidden = true;
  const bRef = byId("board-refresh");
  if (bRef) {
    bRef.classList.add("is-refreshing");
    bRef.disabled = true;
  }
  try {
    const d = await api(force ? "/api/leaderboard?refresh=1" : "/api/leaderboard");
    // Save previous AQI for trend arrows
    boardRows.forEach((r) => { boardPrev[r.id] = r.aqi; });
    boardRows = d.cities; boardAt = Date.now();
    byId("board-meta").textContent = `${d.source}. Updated ${fmtTime(d.updated_at)}.`;
    const ledeEl = byId("india-lede");
    if (ledeEl) ledeEl.textContent = `Particle pollution across ${boardRows.length} cities, worst first. Pick a city to get its plan.`;
    renderBoard();
  } catch (e) {
    const box = byId("board-error"); box.textContent = `The city ranking isn't available: ${e.message}`; box.hidden = false;
  } finally {
    if (bRef) {
      bRef.classList.remove("is-refreshing");
      bRef.disabled = false;
    }
  }
}
function renderBoard() {
  const q = (byId("board-search")?.value || "").toLowerCase().trim();
  const rows = [...boardRows]
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.state.toLowerCase().includes(q))
    .sort((a, b) => boardAsc ? a.aqi - b.aqi : b.aqi - a.aqi);
  fill(byId("board"), rows.map((r, i) => {
    const prev = boardPrev[r.id];
    let trendEl = null;
    if (prev != null && prev !== r.aqi) {
      const up = r.aqi > prev;
      trendEl = h("span", {
        style: `color:${up ? "var(--lv4)" : "var(--lv0)"};font-weight:700;font-size:.8rem;margin-left:.2rem`,
        title: `Was ${prev}, now ${r.aqi}`,
        text: up ? "↑" : "↓"
      });
    }
    const nmSpan = h("span", { class: "nm" }, r.name, trendEl || "", h("small", { text: r.state }));
    return h("li", {}, h("button", { type: "button", onclick: () => pickCity(r.id), "aria-label": `${r.name}: AQI ${r.aqi}, ${r.category}. Open plan.` },
      h("span", { class: "rank", text: i + 1 }),
      nmSpan,
      (() => { const c = h("span", { class: "bar-cell" }, h("div", { class: `bar lv-${r.level}` })); c.firstChild.style.width = `${Math.max(r.aqi / 5, 2)}%`; return c; })(),
      h("span", { class: "av" }, String(r.aqi), h("small", { text: r.category }))));
  }));
}
function pickCity(id) {
  const t = I18N[state.lang] || I18N.en;
  const matched = (state.cfg?.cities || []).find((c) => c.id === id);
  state.userPickedLoc = true;
  state.loc = { city: id, name: matched?.name || cap(id) };
  syncLocationUI(state.loc.name);
  location.hash = "#air";
  load({ ai: state.personal, message: `${t.updating}` });
}
function renderSources() {
  const sv = state.cfg?.services || {};
  const gg = state.cfg?.google || {};
  const row = (name, text, on, onLabel = "connected") => h("li", {},
    h("div", { class: "src-head" },
      h("b", { text: name }),
      h("span", { class: `state${on === true ? " is-on" : ""}`, text: on === true ? onLabel : on === false ? "key not set" : "" })),
    h("p", { text }));
  fill(byId("sources"),
    row("OpenAQ ground monitors", "Aggregates CPCB and partner reference monitors (~30 km radius). Tried first for live PM2.5 and PM10.", sv.openaq),
    row("CPCB real-time AQI via data.gov.in", "Official Indian monitoring station averages. Used automatically if OpenAQ has no fresh reading.", sv.cpcb),
    row("Open-Meteo CAMS + MET Norway Weather", "Atmospheric model for 36-hour PM2.5 forecast, gases (NO₂, O₃, SO₂, CO), plus resilient weather telemetry.", true, "always on"),
    row("Google Gemini AI", "Crafts clear bilingual explanations, safety rationales, and Ask Saans chat answers strictly from verified facts.", sv.gemini),
    row("Google Sign-In & Google Sheets", "Stores user profiles, multi-location environments, and email alert rules securely in your spreadsheet.", Boolean(gg.auth_enabled && gg.sheets_enabled)),
    row("Direct Email Delivery (Brevo / SMTP)", "Sends 1-click and automated scheduled air quality reports via HTTPS API or SMTP.", Boolean(sv.smtp)));
}

/* ------------------------------------------------------------------ routing + language */
function applyLanguage(lang) {
  const t = I18N[lang] || I18N.en;
  // Nav
  const navA = $$(".nav a");
  if (navA[0]) navA[0].textContent = t.navAir;
  if (navA[1]) navA[1].textContent = t.navIndia;
  if (navA[2]) navA[2].textContent = t.navProfile || "Profile";
  if (navA[3]) navA[3].textContent = t.navAbout;

  // Section headers
  const setTxt = (id, str) => { const el = byId(id); if (el) el.textContent = str; };
  setTxt("h-verdicts", t.whatIsSafe);
  setTxt("h-forecast", t.next36);
  setTxt("h-daily", t.yourDay);
  setTxt("h-indoor", t.indoorAir);
  setTxt("h-sustain", t.lowerEmission);
  setTxt("h-chat", t.askSaans);
  setTxt("h-trail", t.sourcesTitle);
  setTxt("geo-text", t.useLocation);
  setTxt("build", t.buildPlan);

  // Household
  const setup = byId("setup");
  const setupSumm = $("summary", setup);
  if (setupSumm) setupSumm.textContent = t.household;
  const hint = byId("household-hint");
  if (hint) hint.textContent = t.householdHint;
  const legends = $$("fieldset legend", setup);
  if (legends[0]) legends[0].textContent = t.extraCare;
  if (legends[1]) legends[1].textContent = t.commuteLegend;
  if (legends[2]) legends[2].textContent = t.homeLegend;
  const memberLabels = { children: t.children, seniors: t.seniors, respiratory: t.respiratory, pregnant: t.pregnant };
  $$('input[name="members"]', setup).forEach((inp) => {
    const labelEl = inp.closest("label");
    if (labelEl && memberLabels[inp.value]) {
      const txtNode = [...labelEl.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
      if (txtNode) txtNode.textContent = ` ${memberLabels[inp.value]}`;
      else labelEl.append(document.createTextNode(` ${memberLabels[inp.value]}`));
    }
  });
  const setFieldLabel = (inputId, text) => {
    const sp = byId(inputId)?.closest("label")?.querySelector("span");
    if (sp && text) sp.textContent = text;
  };
  setFieldLabel("commute-mode", t.commuteHow);
  setFieldLabel("commute-km", t.commuteKm);
  setFieldLabel("commute-days", t.commuteDays);
  setFieldLabel("home-sqft", t.mainRoom);
  setFieldLabel("home-ceil", t.ceilingHeight);
  setFieldLabel("home-cadr", t.cadr);

  // Header/hero controls
  const citySearch = byId("city-search");
  if (citySearch && t.searchPlaceholder) citySearch.placeholder = t.searchPlaceholder;
  const boardSearch = byId("board-search");
  if (boardSearch && t.filterCitiesPlaceholder) boardSearch.placeholder = t.filterCitiesPlaceholder;
  setTxt("h-email", state.lang === "hi" ? (t.emailTitle || "ईमेल से विस्तृत रिपोर्ट भेजें") : "Email detailed report");
  setTxt("email-sub", state.lang === "hi" ? (t.emailSub || "आज का AQI, सलाह और पूर्वानुमान एक क्लिक में ईमेल करें।") : "Send live AQI, personalized suggestions & forecast in one click.");
  const friendEmail = byId("friend-email");
  if (friendEmail) friendEmail.placeholder = state.lang === "hi" ? (t.emailPlaceholder || "किसी और का ईमेल लिखें…") : "Send to another email (e.g. friend@gmail.com)";
  setTxt("send-email-btn", state.lang === "hi" ? "भेजें" : "Send");
  syncAlertsUI();
  setTxt("refresh-text", t.refreshBtn || "Refresh");
  setTxt("board-refresh-text", t.refreshBtn || "Refresh");
  setTxt("share-card", t.saveCard || "Save AQI card");

  // Chat placeholder & chips
  const chatInput = byId("chat-q");
  if (chatInput) chatInput.placeholder = t.chatPlaceholder;
  setTxt("chat-send", t.ask);
  fill(byId("chips"), t.chips.map((c) => h("button", { type: "button", class: "ex", text: c, onclick: () => ask(c) })));

  // Share & sort
  setTxt("share", t.copyBrief);
  const bSort = byId("board-sort");
  if (bSort) bSort.textContent = boardAsc ? t.showWorstFirst : t.showCleanestFirst;

  renderSavedProfiles();
  if (state.plan) renderAll();
}

function route(first) {
  const valid = ["air", "india", "profile", "about"];
  const v = valid.includes(location.hash.slice(1)) ? location.hash.slice(1) : "air";
  for (const name of valid) {
    const el = byId(`view-${name}`);
    if (el) el.hidden = name !== v;
  }
  $$(".nav a").forEach((a) => (a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  if (v === "india") loadBoard();
  if (v === "profile") {
    renderProfileDashboard();
    if (!state.dashLoc && state.user) startNewDashboardProfile();
  }
  if (v === "about" && state.cfg) renderSources();
  if (!first) {
    const focusMap = { air: "verdict", india: "h-india", profile: "h-profile", about: "h-about" };
    byId(focusMap[v])?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

const isNarrow = () => window.matchMedia("(max-width: 979px)").matches;
function applyPersona(p) {
  const t = I18N[state.lang] || I18N.en;
  writeProfile(p.p);
  const matched = (state.cfg?.cities || []).find((c) => c.id === p.city);
  state.userPickedLoc = true;
  state.loc = { city: p.city, name: matched?.name || cap(p.city) };
  syncLocationUI(state.loc.name);
  byId("form-error").hidden = true;
  if (isNarrow()) byId("setup").open = false;
  load({ ai: true, message: `${t.updating}` });
}

/* ------------------------------------------------------------------ init */
async function init() {
  particleSystem = createParticleSystem(byId("air-particles"));

  byId("theme").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("saans-theme", next); } catch { /* ignore */ }
    byId("theme").setAttribute("aria-label", `Switch to ${next === "dark" ? "light" : "dark"} theme`);
    // Re-trigger particle colors for new theme
    if (particleSystem && state.air) {
      particleSystem.setLevel(state.air.current.naqi.level);
    }
  });
  byId("theme").setAttribute("aria-label", `Switch to ${document.documentElement.dataset.theme === "dark" ? "light" : "dark"} theme`);

  $$(".seg button").forEach((b) => b.addEventListener("click", () => {
    if (state.lang === b.dataset.lang) return;
    state.lang = b.dataset.lang;
    $$(".seg button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    applyLanguage(state.lang);
    if (state.plan) load({ ai: true, refresh: false, planOnly: true, message: I18N[state.lang]?.updating || "Updating language…" });
  }));
  window.addEventListener("hashchange", () => {
    $(".top")?.classList.remove("is-hidden");
    route(false);
  });
  route(true);

  // Smart sticky header: hide when scrolling down, show immediately when scrolling up
  let lastScrollY = window.scrollY || 0;
  window.addEventListener("scroll", () => {
    const topEl = $(".top");
    if (!topEl) return;
    const y = window.scrollY || 0;
    if (y <= 20) {
      topEl.classList.remove("is-hidden");
      lastScrollY = y;
      return;
    }
    if (Math.abs(y - lastScrollY) < 8) return;
    if (y > lastScrollY && y > 84) {
      topEl.classList.add("is-hidden");
    } else if (y < lastScrollY) {
      topEl.classList.remove("is-hidden");
    }
    lastScrollY = y;
  }, { passive: true });

  try { state.cfg = await api("/api/config"); }
  catch (e) { showError("Saans couldn't start", e.message, () => location.reload()); byId("verdict").textContent = "Can't reach the server."; return; }

  const syncTopOffset = () => {
    const hdr = $(".top");
    if (hdr) {
      document.documentElement.style.setProperty("--top-h", `${Math.ceil(hdr.getBoundingClientRect().height) + 12}px`);
    }
  };
  syncTopOffset();
  window.addEventListener("resize", syncTopOffset);
  if (typeof ResizeObserver !== "undefined" && $(".top")) {
    new ResizeObserver(syncTopOffset).observe($(".top"));
  }

  state.sheetsEnabled = Boolean(state.cfg?.google?.sheets_enabled);
  try {
    const authMe = await api("/api/auth/me");
    state.user = authMe.user || null;
    state.account = authMe.account || null;
    state.savedProfiles = authMe.profiles || [];
    state.sheetsEnabled = Boolean(authMe.sheets_enabled ?? state.sheetsEnabled);
    if (authMe.warning && state.user) setSheetMsg(authMe.warning, false);
  } catch { /* guest fallback */ }
  renderAuthUI();

  // Initialize Google Identity Services (GIS) when library loads
  const setupGoogleAuth = () => {
    const cid = state.cfg?.google?.client_id;
    const gWrap = byId("google-signin-btn");
    const pgWrap = byId("profile-google-signin");
    if (!cid || !gWrap || state.user) return;
    let tries = 0;
    const tryInit = () => {
      if (window.google?.accounts?.id) {
        window.google.accounts.id.initialize({
          client_id: cid,
          callback: async (resp) => {
            if (!resp?.credential) return;
            try {
              const auth = await post("/api/auth/google", { credential: resp.credential });
              state.user = auth.user;
              state.account = auth.account || null;
              state.savedProfiles = auth.profiles || [];
              state.sheetsEnabled = Boolean(auth.sheets_enabled);
              renderAuthUI();
              startNewDashboardProfile();
              showToast(`Signed in as ${state.account?.display_name || state.user.name || state.user.email}`, "on", 2600);
              if (auth.warning) setSheetMsg(auth.warning, false);
              if (state.savedProfiles.length) {
                const chosen = chooseInitialSavedProfile();
                if (chosen) activateSavedProfile(chosen);
              } else {
                state.personal = true;
                if (state.loc && !state.userPickedLoc) {
                  load({ ai: true, refresh: false, message: "Loading your personalized plan…" });
                } else {
                  state.userPickedLoc = false;
                  detectLocation(true);
                }
              }
            } catch (err) {
              showToast(err.message || "Google Sign-In failed.", "off", 3600);
            }
          },
        });
        const isMobile = window.matchMedia("(max-width: 640px)").matches;
        const themeVal = document.documentElement.dataset.theme === "dark" ? "filled_black" : "outline";
        const btnOpts = isMobile
          ? { type: "icon", theme: themeVal, size: "medium", shape: "circle" }
          : { type: "standard", theme: themeVal, size: "medium", shape: "pill", text: "signin_with" };
        fill(gWrap);
        window.google.accounts.id.renderButton(gWrap, btnOpts);
        if (pgWrap) {
          fill(pgWrap);
          window.google.accounts.id.renderButton(pgWrap, {
            type: "standard", theme: themeVal, size: "large", shape: "pill", text: "signin_with",
          });
        }
        renderAuthUI();
        return;
      }
      if (++tries < 20) setTimeout(tryInit, 250);
    };
    tryInit();
  };
  setupGoogleAuth();

  const triggerFallbackSignIn = () => {
    const cid = state.cfg?.google?.client_id;
    if (!cid) {
      showToast("Add GOOGLE_CLIENT_ID in .env to enable Google Sign-In.", "off", 4200);
      return;
    }
    if (window.google?.accounts?.id) window.google.accounts.id.prompt();
    else showToast("Google Sign-In script is still loading. Try again in a second.", "off", 3000);
  };
  byId("auth-signin-fallback")?.addEventListener("click", triggerFallbackSignIn);
  byId("profile-signin-fallback")?.addEventListener("click", triggerFallbackSignIn);

  byId("user-profile-link")?.addEventListener("click", () => {
    location.hash = "#profile";
  });

  const handleLogout = async () => {
    try { await post("/api/auth/logout", {}); } catch { /* ignore */ }
    state.user = null;
    state.account = null;
    state.savedProfiles = [];
    state.activeProfileId = null;
    state.activeEnv = null;
    state.dashEditId = null;
    state.timerEditId = null;
    state.autoMatchedLocKey = "";
    state.userPickedLoc = false;
    state.personal = false;
    try { localStorage.removeItem("saans_active_profile_id"); } catch { /* ignore */ }
    setSheetMsg("", true);
    setStatusMsg("account-msg", "", true);
    setStatusMsg("dash-msg", "", true);
    renderAuthUI();
    setupGoogleAuth();
    showToast("Signed out — fetching current location.", "info", 2400);
    detectLocation(true);
  };
  byId("logout-btn")?.addEventListener("click", handleLogout);
  byId("prof-logout-btn")?.addEventListener("click", handleLogout);

  // Floating chat drawer toggle
  const chatDrawer = byId("chat-drawer");
  const chatFab = byId("chat-fab");
  const chatClose = byId("chat-close");
  const toggleChatDrawer = (open) => {
    if (!chatDrawer || !chatFab) return;
    chatDrawer.hidden = !open;
    chatFab.setAttribute("aria-expanded", String(open));
    if (open) setTimeout(() => byId("chat-q")?.focus(), 40);
  };
  chatFab?.addEventListener("click", () => toggleChatDrawer(Boolean(chatDrawer?.hidden)));
  chatClose?.addEventListener("click", () => toggleChatDrawer(false));
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && chatDrawer && !chatDrawer.hidden) toggleChatDrawer(false);
  });

  byId("account-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const btn = byId("save-account-btn");
    if (btn) btn.disabled = true;
    setStatusMsg("account-msg", "Saving detailed profile…", true);
    try {
      const accPrev = state.account || {};
      const payload = {
        ...accPrev,
        display_name: byId("acc-display-name")?.value || "",
        phone: byId("acc-phone")?.value || "",
        home_city: byId("acc-home-city")?.value || "",
        alert_aqi: Number(byId("acc-alert-aqi")?.value || 150),
        health_notes: byId("acc-health-notes")?.value || "",
        age_group: byId("acc-age-group")?.value || "",
        occupation: byId("acc-occupation")?.value || "",
        routine_window: byId("acc-routine-window")?.value || "",
        outdoor_activity: byId("acc-outdoor-activity")?.value || "",
        mask_preference: byId("acc-mask-preference")?.value || "",
        sensitivities: $$('input[name="acc-sensitivities"]:checked').map((i) => i.value),
      };
      const res = await post("/api/account", payload);
      state.account = res.account || payload;
      renderAuthUI();
      setStatusMsg("account-msg", "Detailed profile saved.", true);
      showToast("Detailed profile saved & personalized suggestions updated.", "on", 2600);
      if (state.loc) load({ ai: true, refresh: false, message: "Updating personalized suggestions…" });
    } catch (err) {
      setStatusMsg("account-msg", err.message || "Could not save detailed profile.", false);
      showToast(err.message || "Could not save detailed profile.", "off", 3400);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  byId("timer-new-btn")?.addEventListener("click", () => {
    startNewTimerRule();
    setStatusMsg("timer-msg", "Ready to add a new automated email rule.", true);
    byId("timer-label")?.focus();
  });
  byId("timer-condition")?.addEventListener("change", syncMailTimerFields);
  byId("mail-timer-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const btn = byId("save-timer-btn");
    if (btn) btn.disabled = true;
    setStatusMsg("timer-msg", "Saving email rule…", true);
    try {
      const rules = getEmailRulesList();
      const cond = byId("timer-condition")?.value || "aqi_above";
      const labelInput = (byId("timer-label")?.value || "").trim();
      const aqiVal = Math.max(50, Math.min(500, Number(byId("timer-aqi")?.value || state.account?.alert_aqi || 150)));
      const condDefault = {
        aqi_above: `AQI ≥ ${aqiVal} alert`,
        daily_time: `Daily ${byId("timer-time")?.value || "07:30"} IST brief`,
        both: `Daily + AQI ≥ ${aqiVal}`,
        interval_hours: `Every ${byId("timer-interval")?.value || 6}h update`,
      }[cond] || "Automated air brief";

      const ruleObj = {
        rule_id: state.timerEditId || `rule_${Date.now().toString(36)}`,
        label: labelInput || condDefault,
        enabled: Boolean(byId("timer-enabled")?.checked),
        condition: cond,
        schedule_time: byId("timer-time")?.value || "07:30",
        interval_hours: Number(byId("timer-interval")?.value || 6),
        location_id: byId("timer-location")?.value || "",
        alert_aqi: aqiVal,
        last_sent_at: "",
      };

      const existingIdx = state.timerEditId ? rules.findIndex((r) => r.rule_id === state.timerEditId) : -1;
      if (existingIdx >= 0) {
        ruleObj.last_sent_at = rules[existingIdx].last_sent_at || "";
        rules[existingIdx] = ruleObj;
      } else {
        rules.push(ruleObj);
      }

      const wasEdit = existingIdx >= 0;
      state.timerEditId = null;
      await saveEmailRulesArray(rules, wasEdit ? "Email rule updated." : "New email rule saved.");
      setStatusMsg("timer-msg", wasEdit ? "Email rule updated." : "New automated email rule saved.", true);
    } catch (err) {
      setStatusMsg("timer-msg", err.message || "Could not save email rule.", false);
      showToast(err.message || "Could not save email rule.", "off", 3400);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  byId("prof-new-btn")?.addEventListener("click", () => {
    startNewDashboardProfile();
    setStatusMsg("dash-msg", "Ready to add a new location profile.", true);
    byId("dash-label")?.focus();
  });

  byId("dash-use-current-loc")?.addEventListener("click", () => {
    if (!state.loc) {
      showToast("Detect or select a location on My air first.", "off", 2600);
      return;
    }
    setDashLocation({
      name: state.air?.location?.name || state.loc.name || currentSelectedLabel || "Current location",
      lat: state.air?.location?.lat ?? state.loc.lat,
      lon: state.air?.location?.lon ?? state.loc.lon,
      city_id: state.air?.location?.city_id || state.loc.city || null,
    });
  });

  byId("dash-commute-mode")?.addEventListener("change", () => syncCommute("dash-commute-mode", "dash-commute-km", "dash-commute-days"));
  byId("dash-profile-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    saveDashboardProfileToSheet(false);
  });
  byId("dash-apply-btn")?.addEventListener("click", () => saveDashboardProfileToSheet(true));
  byId("dash-del-btn")?.addEventListener("click", async () => {
    if (!state.dashEditId) return;
    const delBtn = byId("dash-del-btn");
    if (delBtn) delBtn.disabled = true;
    try {
      await deleteProfileById(state.dashEditId);
    } finally {
      if (delBtn) delBtn.disabled = false;
    }
  });

  syncLocationUI("");
  fill(byId("commute-mode"), state.cfg.commute_modes.map((m) => h("option", { value: m.id, text: m.label })));
  byId("commute-mode").value = "car";
  const dashModeEl = byId("dash-commute-mode");
  if (dashModeEl) {
    fill(dashModeEl, state.cfg.commute_modes.map((m) => h("option", { value: m.id, text: m.label })));
    dashModeEl.value = "car";
  }
  startNewDashboardProfile();
  fill(byId("examples"), PERSONAS.map((p) => h("button", { type: "button", class: "ex", text: p.label, onclick: () => applyPersona(p) })));
  fill(byId("chips"), I18N.en.chips.map((c) => h("button", { type: "button", class: "ex", text: c, onclick: () => ask(c) })));
  if (isNarrow()) byId("setup").open = false;
  if (location.hash === "#about") renderSources();

  function applyDetectedCoords(coords, detectedName, isAuto = false) {
    if (isAuto && state.userPickedLoc) {
      setLocationUpdating(false);
      return;
    }
    const t = I18N[state.lang] || I18N.en;
    state.geoCoords = coords;
    state.loc = detectedName ? { ...coords, name: detectedName } : coords;
    const inp = byId("city-search");
    if (inp) inp.value = detectedName || "";
    syncLocationUI(detectedName || "");
    load({ ai: state.personal, refresh: true, message: t.updating });
  }

  async function tryIpFallback(isAuto) {
    const reqSeq = state.seq;
    try {
      const ipLoc = await api("/api/ip-location");
      applyDetectedCoords({ lat: ipLoc.lat, lon: ipLoc.lon }, ipLoc.name, isAuto);
    } catch {
      if (reqSeq === state.seq && byId("results")?.getAttribute("aria-busy") !== "true") {
        setLocationUpdating(false);
      }
      if (isAuto) {
        if (!state.userPickedLoc && !state.loc) {
          // If neither GPS nor IP location succeeded, fall back cleanly to Delhi and load household + plan
          state.loc = { lat: 28.6139, lon: 77.2090, name: "Delhi" };
          syncLocationUI("Delhi");
          load({ ai: false, refresh: true, message: "Could not detect location automatically — loading Delhi…" });
        }
      } else {
        showError("Couldn't get your location",
          !window.isSecureContext
            ? "Browser GPS requires HTTPS or localhost, and automatic IP location couldn't resolve. Search or pick your city above."
            : "Location access was blocked or timed out. Search or pick your city instead.");
      }
    }
  }

  function detectLocation(isAuto = false) {
    const t = I18N[state.lang] || I18N.en;
    if (isAuto && state.userPickedLoc) return;
    if (!isAuto) {
      state.userPickedLoc = true;
      hideError();
    } else {
      const vEl = byId("verdict");
      const sEl = byId("summary");
      if (vEl && !state.air) vEl.textContent = "Requesting your location…";
      if (sEl && !state.air) sEl.textContent = "Please allow location permission (or search any Indian city above) to load air quality and your household plan.";
    }
    setLocationUpdating(true, t.locating, { mode: "locating" });
    if (!navigator.geolocation || !window.isSecureContext) {
      tryIpFallback(isAuto);
      return;
    }
    navigator.geolocation.getCurrentPosition((pos) => {
      const coords = { lat: +pos.coords.latitude.toFixed(3), lon: +pos.coords.longitude.toFixed(3) };
      applyDetectedCoords(coords, "", isAuto);
    }, () => {
      tryIpFallback(isAuto);
    }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 });
  }

  byId("commute-mode").addEventListener("change", syncCommute);
  byId("geo").addEventListener("click", () => detectLocation(false));
  const refreshBtn = byId("refresh-btn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      const t = I18N[state.lang] || I18N.en;
      load({ ai: state.personal, refresh: true, message: t.refreshing || "Refreshing live air data…" });
    });
  }
  const boardRefreshBtn = byId("board-refresh");
  if (boardRefreshBtn) {
    boardRefreshBtn.addEventListener("click", () => loadBoard(true));
  }

  byId("profile-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const err = validateForm(), box = byId("form-error");
    box.hidden = !err; box.textContent = err;
    if (err) return;
    if (isNarrow()) { byId("setup").open = false; byId("results").scrollIntoView({ behavior: "smooth" }); }
    load({ ai: true, refresh: !state.air, planOnly: Boolean(state.air) });
  });

  byId("chat-form").addEventListener("submit", (e) => { e.preventDefault(); ask(byId("chat-q").value); });
  byId("board-sort").addEventListener("click", () => {
    const t = I18N[state.lang] || I18N.en;
    boardAsc = !boardAsc;
    byId("board-sort").textContent = boardAsc ? t.showWorstFirst : t.showCleanestFirst;
    renderBoard();
  });

  byId("share").addEventListener("click", async () => {
    const { air, plan } = state; if (!air) return;
    const n = air.current.naqi;
    const t = I18N[state.lang] || I18N.en;
    const text = `Saans, ${air.location.name}, ${fmtTime(air.source.observed_at)}\nAQI ${n.value} (${n.category}). ${plan.headline}\n${plan.summary}\nMask: ${plan.mask.text}`;
    const msg = byId("share-msg");
    try {
      if (navigator.share) await navigator.share({ title: "Today's air", text });
      else { await navigator.clipboard.writeText(text); msg.textContent = t.copied; }
    } catch { msg.textContent = "Couldn't copy. Select the summary text instead."; }
  });

  async function buildAqiCardBlob(air, plan) {
    const n = air.current.naqi, c = air.current;
    const dark = document.documentElement.dataset.theme === "dark";
    const bands = ["#2DBE72", "#8CC63F", "#F2C500", "#F28C1B", "#D12F26", "#8E1B2E"];
    const bandColor = bands[n.level] || bands[2];
    const W = 900, H = 480;
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Background
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    if (dark) { bgGrad.addColorStop(0, "#0A171F"); bgGrad.addColorStop(1, "#122530"); }
    else { bgGrad.addColorStop(0, "#F5F8FA"); bgGrad.addColorStop(1, "#E4ECF0"); }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Band tint glow
    const glow = ctx.createRadialGradient(W - 180, 140, 20, W - 180, 140, 320);
    glow.addColorStop(0, bandColor + "38");
    glow.addColorStop(1, bandColor + "00");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    const ink = dark ? "#E6EEF2" : "#0D1F28";
    const ink2 = dark ? "#8AA4B0" : "#3D5560";

    // Brand + City + Time
    ctx.fillStyle = ink2;
    ctx.font = "600 18px system-ui, sans-serif";
    ctx.fillText(`SAANS  •  ${air.location.name.toUpperCase()}  •  ${fmtTime(air.source.observed_at)}`, 48, 62);

    // Headline wrapped
    ctx.fillStyle = ink;
    ctx.font = "700 40px Georgia, serif";
    const words = plan.headline.split(/\s+/);
    let line = "", y = 128;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > 500) { ctx.fillText(line, 48, y); line = w; y += 48; }
      else line = test;
    }
    if (line) { ctx.fillText(line, 48, y); y += 48; }

    // Summary wrapped
    ctx.fillStyle = ink2;
    ctx.font = "400 20px system-ui, sans-serif";
    const sumWords = plan.summary.split(/\s+/);
    let sLine = "";
    y += 12;
    for (const w of sumWords) {
      const test = sLine ? `${sLine} ${w}` : w;
      if (ctx.measureText(test).width > 500) {
        if (y > 300) { sLine += "…"; break; }
        ctx.fillText(sLine, 48, y); sLine = w; y += 29;
      } else sLine = test;
    }
    if (sLine && y <= 330) ctx.fillText(sLine, 48, y);

    // Bottom metric strip
    ctx.fillStyle = ink;
    ctx.font = "700 24px system-ui, sans-serif";
    const metrics = [
      `PM2.5: ${num(c.pm25)} µg/m³`,
      `PM10: ${num(c.pm10)} µg/m³`,
      `≈ ${plan.cigarettes} cigs/day`,
      plan.breathing_score != null ? `Score: ${plan.breathing_score}/100` : ""
    ].filter(Boolean).join("   •   ");
    ctx.fillText(metrics, 48, H - 56);

    // Right circular AQI ring
    const cx = W - 175, cy = H / 2 - 10, r = 108;
    ctx.lineWidth = 14;
    ctx.strokeStyle = dark ? "#1E3240" : "#C3CED3";
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = bandColor;
    ctx.lineCap = "round";
    const frac = Math.min(1, Math.max(0.04, n.value / 500));
    ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    ctx.font = "700 68px Georgia, serif";
    ctx.fillText(String(Math.round(n.value)), cx, cy + 16);
    ctx.font = "700 18px system-ui, sans-serif";
    ctx.fillText(n.category.toUpperCase(), cx, cy + 48);
    ctx.fillStyle = ink2;
    ctx.font = "500 15px system-ui, sans-serif";
    ctx.fillText(`${n.dominant} AQI`, cx, cy + 72);
    ctx.textAlign = "left";

    return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  }

  const shareCardBtn = byId("share-card");
  if (shareCardBtn) {
    shareCardBtn.addEventListener("click", async () => {
      const { air, plan } = state; if (!air || !plan) return;
      const t = I18N[state.lang] || I18N.en;
      const msg = byId("share-msg");
      try {
        const blob = await buildAqiCardBlob(air, plan);
        if (!blob) throw new Error("canvas failed");
        const slug = (air.location.name || "india").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const file = new File([blob], `saans-${slug}-aqi.png`, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: `${air.location.name} AQI ${air.current.naqi.value}`, text: plan.headline });
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url; a.download = `saans-${slug}-aqi.png`;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          msg.textContent = t.cardSaved || "AQI card saved.";
        }
      } catch {
        msg.textContent = "Couldn't generate AQI card.";
      }
    });
  }

  writeProfile({ members: [], mode: "car", km: 10, days: 5, sqft: 160, ceil: 9, cadr: 0 });
  // For logged-in users with saved location profiles, switch to their saved location first;
  // otherwise detect current location (logged-in without saved locations or guest users).
  if (state.user && state.savedProfiles.length) {
    const initialSp = chooseInitialSavedProfile();
    if (initialSp) activateSavedProfile(initialSp);
    else detectLocation(true);
  } else {
    if (state.user) state.personal = true;
    detectLocation(true);
  }

  const boardSearch = byId("board-search");
  if (boardSearch) boardSearch.addEventListener("input", renderBoard);

  // Direct email report sender & WhatsApp report + card share (messages auto-clear after 3s)
  let emailMsgTimer = null;
  function showActionMsg(msgEl, text, variant = "ok", durationMs = 3000) {
    if (emailMsgTimer) { clearTimeout(emailMsgTimer); emailMsgTimer = null; }
    if (!msgEl) return;
    msgEl.className = `fine email-status${variant === "error" ? " is-error" : variant === "ok" ? " is-ok" : ""}`;
    msgEl.textContent = text;
    if (durationMs > 0 && text) {
      emailMsgTimer = setTimeout(() => {
        msgEl.textContent = "";
        msgEl.className = "fine email-status";
        emailMsgTimer = null;
      }, durationMs);
    }
  }

  async function deliverEmailReport(to, { btn, msgEl, getIdleLabel, onSent } = {}) {
    const { air, plan } = state;
    if (!air || !plan) {
      showToast("Load an air quality location first.", "off", 3000);
      return;
    }
    const t = I18N[state.lang] || I18N.en;
    if (btn) { btn.disabled = true; btn.textContent = t.emailSending || "Sending email…"; }
    showActionMsg(msgEl, t.emailSending || "Sending email…", "pending", 0);
    try {
      const res = await post("/api/email-report", { email: to, location: state.loc, profile: readProfile() });
      if (res.sent) {
        const okText = `${t.emailSentSmtp || "Detailed report sent directly to"} ${to}.`;
        showActionMsg(msgEl, okText, "ok", 3000);
        showToast(okText, "on", 3000);
        if (onSent) onSent();
      } else {
        const setupText = t.emailSmtpNeeded || res.message || "Direct email requires SMTP setup in .env (SMTP_HOST, SMTP_USER, SMTP_PASS).";
        showActionMsg(msgEl, setupText, "error", 3000);
        showToast(setupText, "off", 3000);
      }
    } catch (err) {
      const errText = err.message || "Could not send email right now.";
      showActionMsg(msgEl, errText, "error", 3000);
      showToast(errText, "off", 3000);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = getIdleLabel ? getIdleLabel() : (t.sendEmailBtn || "Send");
      }
    }
  }

  byId("one-click-email-btn")?.addEventListener("click", () => {
    if (!state.user?.email) return;
    deliverEmailReport(state.user.email, {
      btn: byId("one-click-email-btn"),
      msgEl: byId("email-msg"),
      getIdleLabel: () => "Email me",
    });
  });

  byId("whatsapp-share-btn")?.addEventListener("click", async () => {
    const { air, plan } = state;
    if (!air || !plan) {
      showToast("Load an air quality location first.", "off", 3000);
      return;
    }
    const n = air.current.naqi, c = air.current;
    const psugs = (plan.personal_suggestions || []).slice(0, 3);
    const bw = plan.best_window
      ? `Cleanest window: ${plan.best_window.label}${plan.best_window.tomorrow ? " tomorrow" : ""} (AQI ~${plan.best_window.aqi})`
      : "";
    const lines = [
      `*Saans Air Quality Report — ${air.location.name}*`,
      `AQI: *${n.value} (${n.category})* | Score: ${plan.breathing_score ?? "-"}/100`,
      `PM2.5: ${num(c.pm25)} µg/m³ | PM10: ${num(c.pm10)} µg/m³ | ≈ ${plan.cigarettes} cigs/day`,
      "",
      `*${plan.headline}*`,
      plan.summary,
      `Mask: ${plan.mask.text}`,
      bw,
      ...(psugs.length ? ["", "*Personalized Suggestions:*", ...psugs.map((s) => `• ${s.title}: ${s.detail}`)] : []),
    ].filter(Boolean);
    const reportText = lines.join("\n");

    const waBtn = byId("whatsapp-share-btn");
    const msgEl = byId("email-msg");
    if (waBtn) waBtn.disabled = true;
    try {
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
      const blobPromise = buildAqiCardBlob(air, plan);

      if (isMobile && navigator.canShare) {
        const blob = await blobPromise;
        const slug = (air.location.name || "india").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const file = blob ? new File([blob], `saans-${slug}-aqi.png`, { type: "image/png" }) : null;
        if (file && navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `Saans: ${air.location.name} AQI ${n.value}`,
            text: reportText,
          });
          showActionMsg(msgEl, "Shared AQI card & report.", "ok", 3000);
          showToast("Shared AQI card & report.", "on", 3000);
          return;
        }
      }

      let imageCopied = false;
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blobPromise })]);
          imageCopied = true;
        } catch {
          try {
            const blob = await blobPromise;
            if (blob) {
              await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
              imageCopied = true;
            }
          } catch {
            imageCopied = false;
          }
        }
      }
      if (!imageCopied && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(reportText).catch(() => {});
      }
      window.open(`https://wa.me/?text=${encodeURIComponent(reportText)}`, "_blank", "noopener,noreferrer");
      const okTxt = imageCopied
        ? "WhatsApp opened with report — press Ctrl+V in chat to attach the copied AQI card."
        : "WhatsApp opened with report.";
      showActionMsg(msgEl, okTxt, "ok", 3000);
      showToast(okTxt, "on", 3000);
    } catch {
      window.open(`https://wa.me/?text=${encodeURIComponent(reportText)}`, "_blank", "noopener,noreferrer");
    } finally {
      if (waBtn) waBtn.disabled = false;
    }
  });

  byId("sidebar-email-btn")?.addEventListener("click", () => {
    if (!state.user?.email) return;
    deliverEmailReport(state.user.email, {
      btn: byId("sidebar-email-btn"),
      msgEl: byId("email-msg"),
      getIdleLabel: () => "Email detailed report",
    });
  });

  const emailForm = byId("email-form");
  if (emailForm) {
    emailForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const emailInput = byId("friend-email");
      const msg = byId("email-msg");
      const btn = byId("send-email-btn");
      const to = emailInput.value.trim();
      const tld = to.split("@")[1]?.split(".").pop() || "";
      const emailValid = to.length <= 120 && !to.includes("..") && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(to) && /^[A-Za-z]{2,24}$/.test(tld);
      if (!to || !emailValid) {
        const badMsg = "Invalid email address. Please enter a valid email like name@gmail.com.";
        showActionMsg(msg, badMsg, "error", 3000);
        showToast(badMsg, "off", 3000);
        emailInput.focus();
        return;
      }
      const t = I18N[state.lang] || I18N.en;
      deliverEmailReport(to, {
        btn,
        msgEl: msg,
        getIdleLabel: () => t.sendEmailBtn || "Send",
        onSent: () => { emailInput.value = ""; },
      });
    });
  }

  // Auto-update every 5 minutes + immediately when returning to tab/window or reconnecting online
  const maybeAutoUpdate = () => {
    if (document.hidden || !navigator.onLine) return;
    const now = Date.now();
    if (now - state.lastAutoTryAt < 20 * 1000) return;
    if (state.loc && state.air && state.lastAirAt && now - state.lastAirAt >= AUTO_REFRESH_MS) {
      if (byId("results")?.getAttribute("aria-busy") !== "true") {
        state.lastAutoTryAt = now;
        load({
          ai: state.personal,
          refresh: true,
          background: true,
          message: I18N[state.lang]?.autoRefresh || "Auto-refreshing air quality…"
        });
      }
    }
    if (!byId("view-india")?.hidden && boardAt && now - boardAt >= AUTO_REFRESH_MS) {
      state.lastAutoTryAt = now;
      loadBoard(true);
    }
  };
  setInterval(maybeAutoUpdate, 15 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) maybeAutoUpdate(); });
  window.addEventListener("focus", maybeAutoUpdate);
  window.addEventListener("online", maybeAutoUpdate);

  // Register PWA service worker
  if ("serviceWorker" in navigator) {
    const reg = () => navigator.serviceWorker.register("/static/js/sw.js").catch(() => {});
    if (document.readyState === "complete") reg();
    else window.addEventListener("load", reg);
  }

  // Accessible live Indian city / town / area autocomplete combobox (shared between My air & Profile Dashboard)
  function bindCityCombobox(searchInput, sugList, { idPrefix, getSelectedLabel, onSelect }) {
    if (!searchInput || !sugList) return;
    let activeIdx = -1;
    let currentItems = [];
    let debounceTimer = null;
    let searchAbort = null;

    const closeSuggestions = () => {
      sugList.hidden = true;
      searchInput.setAttribute("aria-expanded", "false");
      searchInput.setAttribute("aria-activedescendant", "");
      activeIdx = -1;
    };

    const setHighlight = (idx) => {
      activeIdx = idx;
      const opts = $$("li[role='option']", sugList);
      opts.forEach((li, i) => {
        const isSel = i === activeIdx;
        li.classList.toggle("active", isSel);
        li.setAttribute("aria-selected", String(isSel));
      });
      if (activeIdx >= 0 && opts[activeIdx]) {
        searchInput.setAttribute("aria-activedescendant", opts[activeIdx].id);
        opts[activeIdx].scrollIntoView({ block: "nearest" });
      } else {
        searchInput.setAttribute("aria-activedescendant", "");
      }
    };

    const showStatus = (text, isError = false) => {
      currentItems = [];
      activeIdx = -1;
      fill(sugList, h("li", {
        role: "status",
        class: `s-status${isError ? " s-error" : ""}`,
        text
      }));
      sugList.hidden = false;
      searchInput.setAttribute("aria-expanded", "true");
      searchInput.setAttribute("aria-activedescendant", "");
    };

    const selectPlace = (place) => {
      const displayName = place.state ? `${place.name}, ${place.state}` : place.name;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (searchAbort) searchAbort.abort();
      searchInput.value = displayName;
      closeSuggestions();
      onSelect(place, displayName);
    };

    const showTop10 = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (searchAbort) searchAbort.abort();
      currentItems = TOP_10_CITIES;
      fill(sugList, [
        h("li", { class: "s-head", role: "presentation", text: "Top 10 cities in India" }),
        ...TOP_10_CITIES.map((place, idx) => h("li", {
          id: `${idPrefix}-${idx}`,
          role: "option",
          "aria-selected": "false",
          onmousedown: (ev) => { ev.preventDefault(); selectPlace(place); }
        },
        h("strong", { class: "s-name", text: place.name }),
        h("span", { class: "s-state", text: `, ${place.state}` })))
      ]);
      sugList.hidden = false;
      searchInput.setAttribute("aria-expanded", "true");
      setHighlight(-1);
    };

    const runSearch = async (query) => {
      if (searchAbort) searchAbort.abort();
      searchAbort = new AbortController();
      showStatus("Searching...");
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: searchAbort.signal });
        let data = null;
        try { data = await res.json(); } catch { /* non-JSON */ }
        if (!res.ok) {
          throw new Error(data?.message || "Search failed. Please try again.");
        }
        const results = Array.isArray(data) ? data : [];
        if (searchInput.value.trim() !== query) return;
        if (!results.length) {
          showStatus(`No places found for '${query}'`);
          return;
        }
        currentItems = results;
        fill(sugList, results.map((place, idx) => h("li", {
          id: `${idPrefix}-${idx}`,
          role: "option",
          "aria-selected": "false",
          onmousedown: (ev) => { ev.preventDefault(); selectPlace(place); }
        },
        h("strong", { class: "s-name", text: place.name }),
        place.state ? h("span", { class: "s-state", text: `, ${place.state}` }) : "")));
        sugList.hidden = false;
        searchInput.setAttribute("aria-expanded", "true");
        setHighlight(-1);
      } catch (err) {
        if (err && err.name === "AbortError") return;
        showStatus(err?.message || "Search failed. Check your connection and try again.", true);
      }
    };

    searchInput.addEventListener("input", () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (searchAbort) searchAbort.abort();
      const q = searchInput.value.trim();
      if (q.length < 2) {
        showTop10();
        return;
      }
      showStatus("Searching...");
      debounceTimer = setTimeout(() => runSearch(q), 300);
    });

    const openOnInteract = () => {
      const q = searchInput.value.trim();
      const sel = getSelectedLabel ? getSelectedLabel() : "";
      if (!q || q === sel) {
        searchInput.select?.();
        showTop10();
      } else if (currentItems.length) {
        sugList.hidden = false;
        searchInput.setAttribute("aria-expanded", "true");
      } else if (q.length >= 2) {
        runSearch(q);
      }
    };

    searchInput.addEventListener("focus", openOnInteract);
    searchInput.addEventListener("click", () => { if (sugList.hidden) openOnInteract(); });
    searchInput.addEventListener("blur", () => setTimeout(closeSuggestions, 140));
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closeSuggestions(); return; }
      if (e.key === "ArrowDown" && currentItems.length) {
        e.preventDefault();
        setHighlight(activeIdx < currentItems.length - 1 ? activeIdx + 1 : 0);
        return;
      }
      if (e.key === "ArrowUp" && currentItems.length) {
        e.preventDefault();
        setHighlight(activeIdx > 0 ? activeIdx - 1 : currentItems.length - 1);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (activeIdx >= 0 && currentItems[activeIdx]) {
          selectPlace(currentItems[activeIdx]);
        } else if (currentItems.length) {
          selectPlace(currentItems[0]);
        } else {
          const q = searchInput.value.trim();
          if (q.length >= 2) {
            if (debounceTimer) clearTimeout(debounceTimer);
            runSearch(q);
          }
        }
      }
    });
  }

  bindCityCombobox(byId("city-search"), byId("city-suggestions"), {
    idPrefix: "city-opt",
    getSelectedLabel: () => currentSelectedLabel,
    onSelect: (place, displayName) => {
      const t = I18N[state.lang] || I18N.en;
      state.userPickedLoc = true;
      state.loc = { lat: place.lat, lon: place.lon, name: displayName };
      syncLocationUI(displayName);
      load({ ai: state.personal, message: t.updating });
    }
  });

  bindCityCombobox(byId("dash-loc-search"), byId("dash-loc-suggestions"), {
    idPrefix: "dash-opt",
    getSelectedLabel: () => state.dashLoc?.name || "",
    onSelect: (place, displayName) => {
      setDashLocation({
        lat: place.lat,
        lon: place.lon,
        name: displayName,
        city_id: place.id || null,
      });
    }
  });

  // Setup Alerts button (works with browser push notifications + in-app AQI alert banner)
  const notifyBtn = byId("notify-btn");
  if (notifyBtn) {
    if ("Notification" in window && Notification.permission === "granted" && localStorage.getItem(ALERTS_KEY) === null) {
      try { localStorage.setItem(ALERTS_KEY, "1"); } catch { /* ignore */ }
    }
    syncAlertsUI();

    notifyBtn.addEventListener("click", async () => {
      const t = I18N[state.lang] || I18N.en;
      if (isAlertsEnabled()) {
        setAlertsEnabled(false);
        const box = byId("alert-banner");
        if (box) box.hidden = true;
        showToast(t.alertsOffToast || "Alerts turned off.", "off");
        return;
      }

      let pushGranted = false;
      if ("Notification" in window && window.isSecureContext) {
        try {
          const perm = Notification.permission === "granted"
            ? "granted"
            : await Notification.requestPermission();
          if (perm === "granted") {
            pushGranted = true;
            await sendBrowserNotification("Saans alerts enabled",
              "You'll be alerted whenever air quality reaches Poor (AQI 150+) or worse.");
          }
        } catch {
          pushGranted = false;
        }
      }

      setAlertsEnabled(true);
      showToast(
        pushGranted
          ? (t.alertsOnToast || "Alerts turned on: you'll be notified whenever AQI reaches 150+.")
          : (t.alertsOnInAppToast || "In-app alerts turned on for AQI 150+."),
        "on"
      );
      const th = Number(state.account?.alert_aqi) || 150;
      if (state.air && state.plan && state.air.current.naqi.value >= th) {
        checkAlert(state.air, state.plan, true);
      }
    });
  }
}
init();
