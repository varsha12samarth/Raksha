// Lightweight i18n: translates elements tagged data-i18n="key".
// This file covers core navigation/action strings only (tab labels, buttons, headings).
// Safety-tip content is translated separately — see the TIPS_I18N dictionary in app.js,
// which holds all 5 tip categories in all 5 languages and is rendered by renderTips().
window.RAKSHA_I18N = {
  en: {
    holdHint: "Hold the beacon for three seconds to alert your contacts",
    alerting: "Alerting",
    safetyTimer: "Safety timer",
    quickActions: "Quick actions",
    fakeScreens: "Fake screens",
    nearby: "Nearby help",
    quickDial: "Quick dial",
    handsFree: "Hands-free trigger",
    contactsTitle: "Emergency contacts",
    tabHome: "Home", tabContacts: "Contacts", tabTips: "Safety", tabMore: "More",
  },
  kn: {
    holdHint: "ನಿಮ್ಮ ಸಂಪರ್ಕಗಳಿಗೆ ಎಚ್ಚರಿಕೆ ಕಳುಹಿಸಲು ಮೂರು ಸೆಕೆಂಡ್ ಒತ್ತಿಹಿಡಿಯಿರಿ",
    alerting: "ಎಚ್ಚರಿಕೆ ಗುಂಪು",
    safetyTimer: "ಸುರಕ್ಷತಾ ಟೈಮರ್",
    quickActions: "ತ್ವರಿತ ಕ್ರಿಯೆಗಳು",
    fakeScreens: "ನಕಲಿ ಪರದೆಗಳು",
    nearby: "ಹತ್ತಿರದ ಸಹಾಯ",
    quickDial: "ತ್ವರಿತ ಡಯಲ್",
    handsFree: "ಕೈ-ಮುಕ್ತ ಟ್ರಿಗರ್",
    contactsTitle: "ತುರ್ತು ಸಂಪರ್ಕಗಳು",
    tabHome: "ಮುಖಪುಟ", tabContacts: "ಸಂಪರ್ಕಗಳು", tabTips: "ಸುರಕ್ಷತೆ", tabMore: "ಇನ್ನಷ್ಟು",
  },
  hi: {
    holdHint: "अपने संपर्कों को अलर्ट भेजने के लिए बीकन को तीन सेकंड दबाए रखें",
    alerting: "अलर्ट समूह",
    safetyTimer: "सुरक्षा टाइमर",
    quickActions: "त्वरित कार्य",
    fakeScreens: "नकली स्क्रीन",
    nearby: "आस-पास मदद",
    quickDial: "त्वरित डायल",
    handsFree: "हैंड्स-फ़्री ट्रिगर",
    contactsTitle: "आपातकालीन संपर्क",
    tabHome: "होम", tabContacts: "संपर्क", tabTips: "सुरक्षा", tabMore: "और",
  },
  te: {
    holdHint: "మీ కాంటాక్ట్‌లకు అలర్ట్ పంపడానికి బీకాన్‌ను మూడు సెకన్లు నొక్కి పట్టుకోండి",
    alerting: "అలర్ట్ గుంపు",
    safetyTimer: "భద్రతా టైమర్",
    quickActions: "త్వరిత చర్యలు",
    fakeScreens: "నకిలీ స్క్రీన్‌లు",
    nearby: "సమీప సహాయం",
    quickDial: "త్వరిత డయల్",
    handsFree: "హ్యాండ్స్-ఫ్రీ ట్రిగ్గర్",
    contactsTitle: "అత్యవసర పరిచయాలు",
    tabHome: "హోమ్", tabContacts: "పరిచయాలు", tabTips: "భద్రత", tabMore: "మరిన్ని",
  },
  ta: {
    holdHint: "உங்கள் தொடர்புகளுக்கு எச்சரிக்கை அனுப்ப பீக்கனை மூன்று விநாடிகள் அழுத்தி வையுங்கள்",
    alerting: "எச்சரிக்கை குழு",
    safetyTimer: "பாதுகாப்பு டைமர்",
    quickActions: "விரைவு செயல்கள்",
    fakeScreens: "போலி திரைகள்",
    nearby: "அருகிலுள்ள உதவி",
    quickDial: "விரைவு டயல்",
    handsFree: "கை இல்லா தூண்டல்",
    contactsTitle: "அவசர தொடர்புகள்",
    tabHome: "முகப்பு", tabContacts: "தொடர்புகள்", tabTips: "பாதுகாப்பு", tabMore: "மேலும்",
  },
};

function applyTranslations(lang) {
  const dict = window.RAKSHA_I18N[lang] || window.RAKSHA_I18N.en;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (dict[key]) el.textContent = dict[key];
  });
  const tabLabels = document.querySelectorAll(".tab span:last-child");
  const tabKeys = ["tabHome", "tabContacts", "tabTips", "tabMore"];
  tabLabels.forEach((el, i) => { if (dict[tabKeys[i]]) el.textContent = dict[tabKeys[i]]; });
}
