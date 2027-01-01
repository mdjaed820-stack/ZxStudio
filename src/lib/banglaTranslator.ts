export type AppLocale = 'en' | 'bn';

export const LOCALE_STORAGE_KEY = 'zx_locale';

const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBanglaDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BENGALI_DIGITS[Number(d)] ?? d);
}

export const EN_TO_BN_DICT = {
  // Navigation & Shell
  'nav.catalog': 'ক্যাটালগ',
  'nav.orders': 'অর্ডার',
  'nav.releases': 'রিলিজ',
  'nav.posters': 'পোস্টার',
  'nav.admin': 'অ্যাডমিন',
  'nav.support': 'সাপোর্ট',
  'nav.signIn': 'সাইন ইন',
  'nav.signOut': 'সাইন আউট',
  'nav.newOrder': 'নতুন অর্ডার',
  'nav.poweredBy': 'ZxStudio দ্বারা পরিচালিত',
  'nav.byStudio': 'ZxStudio দ্বারা',
  'nav.brandTaglineFallback': 'সম্পূর্ণ পরিচালিত হোস্টিং ও তাৎক্ষণিক কাস্টম ডোমেইন',
  'nav.footerTrust': 'এন্টারপ্রাইজ নিরাপত্তা · স্বয়ংক্রিয় SSL · ২৪/৭ ক্লাউড আপটাইম',
  'nav.dismissNotice': 'বার্তা বন্ধ করুন',
  'nav.langSwitchLabel': 'ভাষা পরিবর্তন (English / বাংলা)',

  // Catalog Hero & Overview Card
  'catalog.eyebrow': 'রেডি ওয়েবসাইট · অনলাইন শপ · টেলিগ্রাম বট',
  'catalog.heroTitle':
    'কোডিং ছাড়াই মাত্র ২ মিনিটে আপনার নিজস্ব ওয়েবসাইট, অনলাইন শপ বা টেলিগ্রাম বট চালু করুন।',
  'catalog.heroSubtitle':
    'প্রথমে যেকোনো লাইভ ডেমো দেখুন, ফ্রি *.{root} লিংক বা নিজের ডোমেইন বেছে নিন এবং বিকাশ, নগদ বা রকেটে পেমেন্ট করুন। বাকি সবকিছু আমরাই অটোমেটিক সেটআপ করে দিই।',
  'catalog.launchApp': 'অ্যাপ চালু করুন',
  'catalog.myOrders': 'আমার অর্ডার',
  'catalog.whatsNew': 'নতুন আপডেট',
  'catalog.trustPrivate': 'নিরাপদ ও প্রাইভেট ডেটা',
  'catalog.trustFreeLink': 'ফ্রি *.{root} লিংক',
  'catalog.trustHosting': 'হোস্টিং ও আপডেট অন্তর্ভুক্ত',

  'catalog.overviewTitle': 'সবকিছু আপনার হয়ে সেটআপ করা হয়',
  'catalog.overviewSubtitle': 'কোনো কোডিং, সার্ভার বা জটিল সেটআপের ঝামেলা নেই',
  'catalog.twoMinSetup': '২ মিনিটে সেটআপ',
  'catalog.readyApps': 'রেডি অ্যাপ',
  'catalog.liveSites': 'লাইভ সাইট',
  'catalog.hostingSsl': 'হোস্টিং ও SSL',
  'catalog.included': 'অন্তর্ভুক্ত',
  'catalog.easyCheckout': 'সহজ পেমেন্ট',
  'catalog.checkoutMethods': 'বিকাশ · নগদ · রকেট',
  'catalog.freeWebLink': 'ফ্রি ওয়েব লিংক',
  'catalog.privateAdmin': 'নিজস্ব প্রাইভেট অ্যাডমিন',
  'catalog.manageAnytime': 'যেকোনো সময় ম্যানেজ করুন',
  'catalog.securityLock': 'সিকিউরিটি লক ও আপডেট',
  'catalog.autoPercent': '১০০% অটোমেটিক',

  // How It Works
  'catalog.howItWorks': 'কিভাবে কাজ করে',
  'catalog.howItWorksSub': 'অ্যাপ পছন্দ করা থেকে সাইট লাইভ হওয়া পর্যন্ত মাত্র ৩টি সহজ ধাপ',
  'catalog.step1Title': 'একটি রেডি অ্যাপ বেছে নিন',
  'catalog.step1Desc': 'লাইভ ডেমো ও বিস্তারিত দেখুন',
  'catalog.step2Title': 'আপনার লিংক বেছে নিন',
  'catalog.step2DescPrefix': 'ফ্রি',
  'catalog.step2DescSuffix': 'সাবডোমেইন বা নিজের ডোমেইন',
  'catalog.step3Title': 'অটো-লঞ্চ',
  'catalog.step3Desc': 'অর্ডারের সাথে সাথেই ইনস্ট্যান্ট সেটআপ',

  // Plan Filter & Grid
  'catalog.filterAll': 'সব অ্যাপ',
  'catalog.filterDedicated': 'ডেডিকেটেড প্ল্যান',
  'catalog.filterStandard': 'স্ট্যান্ডার্ড প্ল্যান',
  'catalog.filterStarter': 'স্টার্টার প্ল্যান',
  'catalog.loadingApps': 'রেডি অ্যাপ লোড হচ্ছে…',
  'catalog.readyCountSingle': 'টি লাইভ ডেমোসহ রেডি অ্যাপ',
  'catalog.readyCountPlural': 'টি লাইভ ডেমোসহ রেডি অ্যাপ',
  'catalog.noMatch': 'এই প্ল্যান ফিল্টারে কোনো সক্রিয় অ্যাপ নেই।',
  'catalog.showAllApps': 'সব অ্যাপ দেখুন',
  'catalog.readyIn2Min': '২ মিনিটেই রেডি',
  'catalog.freeOrOwnDomain': 'ফ্রি *.{root} বা নিজের ডোমেইন',
  'catalog.chooseOption': 'অপশন বেছে নিন',
  'catalog.recommended': 'প্রস্তাবিত',
  'catalog.renewLabel': 'নবায়ন {price} / {days} দিন',
  'catalog.viewDetails': 'বিস্তারিত',
  'catalog.liveDemo': 'লাইভ ডেমো',
  'catalog.orderBtn': 'অর্ডার করুন',

  // Why Launch Footer Strip
  'catalog.whyTitle': '{root}-এর সাথে কেন শুরু করবেন?',
  'catalog.whySubtitle': 'ব্যবসা পরিচালনার জন্য তৈরি — কোনো কারিগরি দক্ষতার প্রয়োজন নেই',
  'catalog.why1Title': 'কেনার আগে পরীক্ষা করুন',
  'catalog.why1Desc':
    'অর্ডার করার আগে আপনার ফোন বা কম্পিউটারে অ্যাপটি কীভাবে কাজ করে তা দেখতে লাইভ ডেমো ক্লিক করুন।',
  'catalog.why2Title': 'দ্রুত লোকাল পেমেন্ট',
  'catalog.why2Desc':
    'বিকাশ, নগদ, রকেট বা USDT দিয়ে নিরাপদে পেমেন্ট করুন এবং সাথে সাথে অর্ডার কনফার্মেশন পান।',
  'catalog.why3Title': 'ফ্রি ওয়েব লিংক অন্তর্ভুক্ত',
  'catalog.why3DescPrefix': 'ফ্রি',
  'catalog.why3DescSuffix':
    'লিংকে সাথে সাথে শুরু করুন অথবা যেকোনো সময় আপনার নিজের ডোমেইন যুক্ত করুন।',
  'catalog.why4Title': 'স্বয়ংক্রিয় আপডেট',
  'catalog.why4Desc':
    'আপনার সাইট দ্রুত থাকে, HTTPS নিরাপত্তায় সুরক্ষিত থাকে এবং নতুন ফিচার স্বয়ংক্রিয়ভাবে আপডেট হয়।',

  // Project Details Modal
  'details.whatItDoes': 'এই অ্যাপটি কী করে',
  'details.features': 'সুবিধাসমূহ',
  'details.whoItsFor': 'কাদের জন্য তৈরি',
  'details.whatsIncluded': 'যা যা থাকছে',
  'details.yourLiveLink': 'আপনার লাইভ লিংক',
  'details.liveDemoAndLink': 'লাইভ ডেমো ও আপনার ওয়েব লিংক',
  'details.liveProtected': 'লাইভ ও সুরক্ষিত',
  'details.copy': 'কপি',
  'details.copied': 'কপি হয়েছে',
  'details.openLiveSite': 'লাইভ সাইট খুলুন',
  'details.openLiveDemo': 'লাইভ ডেমো দেখুন',
  'details.exampleFreeLink': 'উদাহরণ ফ্রি লিংক:',
  'details.exampleLinkHint':
    'পেমেন্টের পরপরই আপনার পছন্দের *.{root} লিংকে বা নিজের ডোমেইনে সাইট স্বয়ংক্রিয়ভাবে চালু হবে।',
  'details.planSummary': 'প্ল্যান ও সেটআপ সারাংশ',
  'details.plan': 'প্ল্যান',
  'details.priceRenewal': 'মূল্য ও নবায়ন',
  'details.webLinkOptions': 'ওয়েব লিংক অপশন',
  'details.freeLinkOnly': 'ফ্রি *.{root} লিংক',
  'details.ownOrFreeLink': 'নিজের ডোমেইন অথবা ফ্রি *.{root}',
  'details.privacySecurity': 'গোপনীয়তা ও নিরাপত্তা',
  'details.privateAutoSsl': 'প্রাইভেট ডেটা ও অটো SSL লক',
  'details.orderId': 'অর্ডার আইডি',
  'details.webAddress': 'আপনার ওয়েব ঠিকানা',
  'details.planValidity': 'প্ল্যান মেয়াদ',
  'details.payment': 'পেমেন্ট',
  'details.availableEditions': 'উপলব্ধ সংস্করণসমূহ',
  'details.seeWhatsNew': 'নতুন আপডেট দেখুন →',
  'details.close': 'বন্ধ করুন',
  'details.orderNow': 'এখনই অর্ডার করুন',

  // Order Modal
  'order.completePayment': 'আপনার পেমেন্ট সম্পন্ন করুন',
  'order.launchYourApp': 'আপনার অ্যাপ চালু করুন',
  'order.subFreeInstant': 'পেমেন্টের পরপরই আপনার সাইট অটোমেটিক লাইভ হয়ে যাবে।',
  'order.subPreview': 'পেমেন্ট শেষ হওয়ার সাথে সাথেই আপনার ফ্রি *.{root} লিংক লাইভ হবে।',
  'order.subCustom': 'পেমেন্ট শেষ হওয়ার সাথে সাথেই আপনার সাইট চালুর প্রক্রিয়া শুরু হবে।',
  'order.hintFreeInstant': 'ডোমেইনের প্রয়োজন নেই — সরাসরি ফ্রি ইনস্ট্যান্ট লিংকে চালু হবে।',
  'order.hintPickLink': 'আপনার নিজের ডোমেইন ব্যবহার করুন অথবা ফ্রি *.{root} লিংকে চালু করুন।',
  'order.appLabel': 'নির্বাচিত অ্যাপ',
  'order.editionLabel': 'সংস্করণ',
  'order.yourLink': 'আপনার লিংক',
  'order.freeWebLink': 'ফ্রি ওয়েব লিংক',
  'order.yourDomain': 'আপনার ডোমেইন',
  'order.invoiceId': 'ইনভয়েস আইডি',
  'order.totalPayable': 'মোট পরিশোধযোগ্য',
  'order.selectPayMethod': 'পেমেন্ট মাধ্যম বেছে নিন (BDT বা USDT BEP20)',
  'order.openTakaPulse': 'TakaPulse চেকআউট খুলুন',
  'order.confirmAutoLaunch': 'পেমেন্ট নিশ্চিত করে চালু করুন',
  'order.confirmLaunchLink': 'পেমেন্ট নিশ্চিত করে লিংক চালু করুন',
  'order.confirmContinue': 'পেমেন্ট নিশ্চিত করে এগিয়ে যান',
  'order.viewDashboard': 'অর্ডার ড্যাশবোর্ডে দেখুন',
  'order.safeCheckout': 'নিরাপদ ও যাচাইকৃত চেকআউট · পেমেন্টের পর স্বয়ংক্রিয় সেটআপ',
  'order.selectedApp': 'অ্যাপ নির্বাচন করুন',
  'order.chooseEdition': 'সংস্করণ বেছে নিন',
  'order.pickYourLink': 'আপনার লিংক বেছে নিন',
  'order.ownDomainBtn': 'নিজের ডোমেইন',
  'order.freeSubdomainBtn': 'ফ্রি সাবডোমেইন',
  'order.readyDomain': 'প্রস্তুত ডোমেইন:',
  'order.yourFreeLink': 'আপনার ফ্রি লিংক:',
  'order.noDomainTip':
    'এখনো ডোমেইন নেই? ফ্রি *.{root} লিংকে সাথে সাথেই শুরু করুন এবং পরে যেকোনো সময় নিজের ডোমেইন যুক্ত করুন।',
  'order.paymentMethod': 'পেমেন্ট পদ্ধতি',
  'order.instantPay': 'তাৎক্ষণিক পেমেন্ট',
  'order.manualTrx': 'ম্যানুয়াল TrxID',
  'order.payLater': 'পরে পেমেন্ট',
  'order.fastCheckoutTitle': 'বিকাশ, নগদ ও রকেটে দ্রুত চেকআউট',
  'order.senderNumber': 'প্রেরকের নম্বর',
  'order.trxIdLabel': 'ট্রানজেকশন আইডি (TrxID)',
  'order.trxIdPlaceholder': 'ট্রানজেকশন আইডি লিখুন',
  'order.payLaterNote':
    'আপনার অর্ডারটি আপনার ড্যাশবোর্ডে পেমেন্ট অপেক্ষমাণ অবস্থায় সেভ থাকবে, যাতে পরে সুবিধামতো পেমেন্ট করতে পারেন।',
  'order.cancel': 'বাতিল',
  'order.continueTakaPulse': 'TakaPulse-এ এগিয়ে যান',
  'order.placeOrderTrx': 'অর্ডার ও TrxID জমা দিন',
  'order.saveUnpaid': 'অর্ডার সেভ করুন',
  'order.freeInstantTitle': 'ফ্রি ইনস্ট্যান্ট ওয়েব লিংক অন্তর্ভুক্ত — কোনো ডোমেইনের প্রয়োজন নেই',
  'order.freeInstantDesc':
    'পেমেন্টের পরপরই আপনার লাইভ HTTPS লিংক স্বয়ংক্রিয়ভাবে তৈরি হবে। পরে যেকোনো সময় আমার অর্ডার থেকে নিজের ডোমেইন যুক্ত করতে পারবেন।',
  'order.setupRenewalLine': 'সেটআপ {setup} · নবায়ন {renewal} / {days} দিন · {plan}',
  'order.usdtApprox': 'TakaPulse-এর মাধ্যমে BNB Smart Chain (BEP20)-এ আনুমানিক {usdt} USDT।',
  'order.autoAssigned': 'লঞ্চের সাথে সাথেই অটোমেটিক তৈরি হবে',
  'order.tkpInstantDesc': 'পেমেন্ট শেষ হওয়ার সাথে সাথেই আপনার ফ্রি ইনস্ট্যান্ট ওয়েব লিংক চালু হয়ে যাবে।',
  'order.tkpPreviewDesc': 'পেমেন্ট শেষ হওয়ার সাথে সাথেই আপনার ফ্রি *.{root} লিংক অটোমেটিক চালু হবে।',
  'order.tkpCustomDesc': 'সহজ ডোমেইন সংযোগ নির্দেশনাসহ অটোমেটিক লঞ্চ শুরু করতে পেমেন্ট সম্পন্ন করুন।',
  'order.manualSendPrefix': 'নিচের নম্বরে {method} সেন্ড-মানি করে',
  'order.manualSendMiddle': 'পাঠান:',
  'order.manualSendSuffix': '— এরপর নিচে প্রেরকের নম্বর ও ট্রানজেকশন আইডি (TrxID) লিখুন।',

  // Auth / Orders Gate / Login
  'auth.checkingSession': 'আপনার সেশন যাচাই হচ্ছে…',
  'auth.checkingAdminSession': 'অ্যাডমিন সেশন যাচাই হচ্ছে…',
  'auth.ordersSignInTitle': 'আপনার অর্ডার দেখতে অনুগ্রহ করে সাইন ইন করুন',
  'auth.ordersSignInDesc':
    'আপনার অর্ডার করা ওয়েবসাইট, ডোমেইন সেটিংস এবং নবায়ন পরিচালনা করতে আপনার অ্যাকাউন্ট বা গুগল দিয়ে সাইন ইন করুন।',
  'auth.signInGoogle': 'সাইন ইন / গুগল লগইন',
  'auth.createAccount': 'অ্যাকাউন্ট তৈরি করুন',
  'auth.browseCatalog': 'ক্যাটালগ দেখুন',
  'auth.signInToBrand': '{brand}-এ সাইন ইন করুন',
  'auth.createBrandAccount': '{brand} অ্যাকাউন্ট তৈরি করুন',
  'auth.signInTab': 'সাইন ইন',
  'auth.signUpTab': 'সাইন আপ',
  'auth.continueGoogle': 'গুগল দিয়ে চালিয়ে যান',
  'auth.connectingGoogle': 'গুগলের সাথে সংযোগ হচ্ছে…',
  'auth.orEmail': 'অথবা ইমেইল দিয়ে',
  'auth.fullName': 'পুরো নাম',
  'auth.email': 'ইমেইল ঠিকানা',
  'auth.password': 'পাসওয়ার্ড',
  'auth.signingIn': 'সাইন ইন হচ্ছে…',
  'auth.creatingAccount': 'অ্যাকাউন্ট তৈরি হচ্ছে…',
  'auth.protectedAccess': 'সুরক্ষিত অ্যাকাউন্ট অ্যাক্সেস · তাৎক্ষণিক ড্যাশবোর্ড সিঙ্ক',

  // Docs Restricted Gate
  'docs.badge': '৪০৩ · শুধুমাত্র অ্যাডমিন প্রবেশাধিকার',
  'docs.title': 'অভ্যন্তরীণ সেটআপ ডকুমেন্টেশন সংরক্ষিত',
  'docs.desc':
    'প্ল্যাটফর্ম সেটআপ গাইড ও অভ্যন্তরীণ ডিপ্লয়মেন্ট টুলস শুধুমাত্র অনুমোদিত অ্যাডমিনদের জন্য সীমাবদ্ধ।',
  'docs.returnCatalog': 'ক্যাটালগে ফিরে যান',
  'docs.adminSignIn': 'অ্যাডমিন সাইন ইন',

  // Dashboard
  'dash.eyebrow': 'ক্লায়েন্ট লঞ্চ পোর্টাল',
  'dash.title': 'আমার অর্ডার ও সাইটসমূহ',
  'dash.subtitle':
    'নবায়ন পরিচালনা করুন, ডোমেইন স্বাস্থ্য যাচাই করুন, প্রিভিউ মোড থেকে কাস্টম ডোমেইন যুক্ত করুন বা সাপোর্টে যোগাযোগ করুন।',
  'dash.browsePackages': 'অ্যাপ দেখুন',
  'dash.totalOrders': 'মোট অর্ডার',
  'dash.liveOnline': 'লাইভ ও সক্রিয়',
  'dash.needsAction': 'কার্যক্রম প্রয়োজন',
  'dash.searchPlaceholder': 'ডোমেইন, অর্ডার আইডি বা TrxID খুঁজুন…',
  'dash.filterAll': 'সব ({n})',
  'dash.filterLive': 'লাইভ ({n})',
  'dash.filterAttention': 'কার্যক্রম প্রয়োজন ({n})',
  'dash.filterPreview': 'প্রিভিউ',
  'dash.loadingOrders': 'আপনার অর্ডার লোড হচ্ছে…',
  'dash.noOrdersTitle': 'এখনো কোনো অর্ডার নেই',
  'dash.noOrdersDesc':
    'সাথে সাথেই চালু করতে আপনার নিজস্ব ডোমেইন অথবা ফ্রি সাবডোমেইন দিয়ে ক্যাটালগ থেকে একটি অ্যাপ অর্ডার করুন।',
  'dash.noMatchTitle': 'কোনো মিল পাওয়া যায়নি',
  'dash.noMatchDesc': 'আপনার বর্তমান সার্চ বা ফিল্টারের সাথে কোনো অর্ডার মেলেনি।',
  'dash.resetFilters': 'ফিল্টার রিসেট করুন',
  'dash.stepPlaced': 'অর্ডার সম্পন্ন',
  'dash.stepVerified': 'পেমেন্ট যাচাই',
  'dash.stepConnected': 'ডোমেইন যুক্ত',
  'dash.stepLive': 'লাইভ সাইট',
  'dash.showingOrders': 'মোট {total}টির মধ্যে {shown}টি অর্ডার দেখানো হচ্ছে',
  'dash.renewalStatus': 'নবায়ন অবস্থা',
  'dash.renewNow': 'এখনই নবায়ন ({price})',
  'dash.cycleEnds': 'মেয়াদ শেষ {rel}',
  'dash.addConnectDomain': 'ডোমেইন যুক্ত / সংযোগ',
  'dash.changeDomain': 'ডোমেইন পরিবর্তন',
  'dash.removeDomain': 'ডোমেইন সরান',
  'dash.checkDnsSsl': 'DNS ও SSL যাচাই',
  'dash.checking': 'যাচাই হচ্ছে...',
  'dash.viewDetails': 'বিস্তারিত দেখুন',
  'dash.contactSupport': 'সাপোর্টে যোগাযোগ',
  'dash.openLiveSite': 'লাইভ সাইট খুলুন',
  'dash.updateNow': 'এখনই আপডেট',
  'dash.forceSyncKv': 'KV সিঙ্ক করুন',
  'dash.syncingKv': 'KV সিঙ্ক হচ্ছে…',
  'dash.payViaTakaPulse': 'TakaPulse-এ পেমেন্ট',
  'dash.hostedCheckout': 'হোস্টেড চেকআউট',
  'dash.submitTrxId': 'TrxID জমা দিন',
  'dash.pendingPayBanner':
    'পেমেন্ট বাকি আছে। সাইট চালু করতে TakaPulse দিয়ে তাৎক্ষণিক পেমেন্ট সম্পন্ন করুন অথবা ম্যানুয়াল TrxID জমা দিন।',

  // Support Modal
  'support.title': '{brand} সাপোর্ট',
  'support.subtitle': 'অর্ডার, ডোমেইন ও নবায়নের জন্য দ্রুত সহায়তা',
  'support.noChannels':
    'সাপোর্ট যোগাযোগের মাধ্যমগুলো আপডেট করা হচ্ছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  'support.telegramTitle': 'টেলিগ্রাম লাইভ চ্যাট',
  'support.fastestResponse': 'সবচেয়ে দ্রুত উত্তর',
  'support.whatsappTitle': 'হোয়াটসঅ্যাপ সাপোর্ট',
  'support.whatsappSubtitle': '{display} · সরাসরি মেসেজিং',
  'support.emailTitle': 'ইমেইল সাপোর্ট',
  'support.emailSubtitle': '{display} · বিলিং ও অ্যাকাউন্ট সহায়তা',
  'support.typicalReply': 'সাধারণত ১৫ মিনিটের মধ্যে উত্তর দেওয়া হয়',
  'support.close': 'বন্ধ করুন',

  // Public Releases View
  'releases.eyebrow': 'লাইভ রিলিজ ট্র্যাকার ও আপডেট',
  'releases.title': 'নতুন আপডেট ও রিলিজ নোটস',
  'releases.subtitle':
    'সব রেডি অ্যাপের সর্বশেষ সংস্করণ, নতুন ফিচার এবং নিরাপত্তা আপডেট এখানে দেখুন।',
  'releases.managedPlatforms': 'পরিচালিত প্ল্যাটফর্ম',
  'releases.managedPlatformsSub': 'লাইভ ডেমোসহ নিয়মিত রক্ষণাবেক্ষণ করা হয়',
  'releases.publishedUpdates': 'প্রকাশিত আপডেট',
  'releases.publishedUpdatesSub': 'ফিচার উন্নয়ন ও নিরাপত্তা আপডেট',
  'releases.rolloutExp': 'আপডেট অভিজ্ঞতা',
  'releases.zeroDowntime': 'শূন্য ডাউনটাইম',
  'releases.rolloutSub': 'সক্রিয় প্ল্যানে অটোমেটিক আপগ্রেড অন্তর্ভুক্ত',
  'releases.packageNotes': 'অ্যাপ রিলিজ নোটস',
  'releases.searchPlaceholder': 'সংস্করণ বা হাইলাইটস খুঁজুন…',
  'releases.searchAria': 'রিলিজ নোটস খুঁজুন',
  'releases.clearSearch': 'সার্চ মুছুন',
  'releases.allPackages': 'সব অ্যাপ',
  'releases.currentPrefix': 'বর্তমান · ',
  'releases.autoZeroDowntime': 'স্বয়ংক্রিয় শূন্য-ডাউনটাইম আপডেট অন্তর্ভুক্ত',
  'releases.noFeedConfigured': 'এই অ্যাপের জন্য এখনো কোনো লাইভ রিলিজ ফিড যুক্ত করা হয়নি।',
  'releases.noMatchTitle': 'আপনার সার্চের সাথে কোনো রিলিজ নোট মেলেনি',
  'releases.noMatchDesc': 'ভিন্ন কোনো সংস্করণ নম্বর দিয়ে খুঁজুন অথবা অ্যাপ ফিল্টার রিসেট করুন।',
  'releases.resetFilters': 'রিলিজ ফিল্টার রিসেট করুন',

  // Status Badges
  'status.live': 'লাইভ',
  'status.provisioning': 'সেটআপ হচ্ছে',
  'status.updating': 'আপডেট হচ্ছে',
  'status.awaiting_ns': 'NS অপেক্ষায়',
  'status.payment_submitted': 'পেমেন্ট যাচাই',
  'status.awaiting_payment': 'পেমেন্ট বাকি',
  'status.suspended': 'স্থগিত',
  'status.suspended_expired': 'মেয়াদোত্তীর্ণ',
  'status.failed': 'ব্যর্থ',
  'status.cancelled_ns_expired': 'NS মেয়াদ শেষ',
  'acct.active': 'সক্রিয়',
  'acct.full': 'পূর্ণ (100/100)',
  'acct.flagged': 'সতর্কতা',
  'acct.disabled': 'নিষ্ক্রিয়',
} as const;

export type TranslationKey = keyof typeof EN_TO_BN_DICT;

export function interpolateTemplate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => {
    const val = vars[key];
    return val !== undefined && val !== null ? String(val) : `{${key}}`;
  });
}

export function formatPlanLabelForLocale(
  tierName: 'dedicated' | 'shared_medium' | 'shared_light' | string,
  locale: AppLocale
): string {
  if (locale === 'bn') {
    if (tierName === 'dedicated') return 'ডেডিকেটেড প্ল্যান';
    if (tierName === 'shared_medium') return 'স্ট্যান্ডার্ড প্ল্যান';
    return 'স্টার্টার প্ল্যান';
  }
  if (tierName === 'dedicated') return 'Dedicated Plan';
  if (tierName === 'shared_medium') return 'Standard Plan';
  return 'Starter Plan';
}

export function formatRelativeDateForLocale(
  iso: string | null | undefined,
  locale: AppLocale
): string {
  if (!iso) return '—';
  const diffMs = Date.parse(iso) - Date.now();
  if (Number.isNaN(diffMs)) return '—';
  const absHours = Math.round(Math.abs(diffMs) / 3600000);
  if (locale === 'bn') {
    if (absHours < 1) return diffMs >= 0 ? '<১ ঘণ্টায়' : '<১ ঘণ্টা আগে';
    if (absHours < 48) {
      const h = toBanglaDigits(absHours);
      return diffMs >= 0 ? `${h} ঘণ্টায়` : `${h} ঘণ্টা আগে`;
    }
    const days = toBanglaDigits(Math.round(absHours / 24));
    return diffMs >= 0 ? `${days} দিনে` : `${days} দিন আগে`;
  }
  if (absHours < 1) return diffMs >= 0 ? 'in <1h' : '<1h ago';
  if (absHours < 48) return diffMs >= 0 ? `in ${absHours}h` : `${absHours}h ago`;
  const days = Math.round(absHours / 24);
  return diffMs >= 0 ? `in ${days}d` : `${days}d ago`;
}

const EXACT_DYNAMIC_PHRASES_BN: Array<[RegExp, string]> = [
  [
    /^Fast, ready-to-launch storefront with online payments & instant setup\.?$/i,
    'অনলাইন পেমেন্ট ও তাৎক্ষণিক সেটআপসহ দ্রুত ব্যবহারযোগ্য রেডি স্টোরফ্রন্ট।',
  ],
  [
    /^Complete ready-to-run Telegram bot & web app with automated hosting\.?$/i,
    'স্বয়ংক্রিয় হোস্টিংসহ সম্পূর্ণ রেডি টেলিগ্রাম বট এবং ওয়েব অ্যাপ।',
  ],
  [
    /^Managed edge web deployment$/i,
    'অটোমেটিক ক্লাউড ওয়েব ডিপ্লয়মেন্ট',
  ],
  [
    /^Full Admin Panel$/i,
    'সম্পূর্ণ অ্যাডমিন প্যানেল',
  ],
  [
    /^bKash \/ Nagad \/ Rocket Ready$/i,
    'বিকাশ / নগদ / রকেট পেমেন্ট রেডি',
  ],
  [
    /^Free Subdomain & Custom Domain$/i,
    'ফ্রি সাবডোমেইন ও কাস্টম ডোমেইন',
  ],
  [
    /^Automatic HTTPS & Updates$/i,
    'স্বয়ংক্রিয় HTTPS ও আপডেট',
  ],
  [
    /^Mobile-first fast design$/i,
    'মোবাইল-বান্ধব দ্রুত ডিজাইন',
  ],
  [
    /^Shop owners & digital sellers$/i,
    'শপ মালিক ও ডিজিটাল বিক্রেতা',
  ],
  [
    /^Gaming top-up & voucher businesses$/i,
    'গেমিং টপ-আপ ও ভাউচার ব্যবসা',
  ],
  [
    /^Online entrepreneurs launching fast$/i,
    'দ্রুত ব্যবসা শুরু করতে চাওয়া উদ্যোক্তা',
  ],
  [
    /^Telegram community & bot owners$/i,
    'টেলিগ্রাম কমিউনিটি ও বট মালিক',
  ],
  [
    /^Service businesses needing automation$/i,
    'অটোমেশন প্রয়োজন এমন সার্ভিস ব্যবসা',
  ],
  [
    /^Creators & digital product sellers$/i,
    'ক্রিয়েটর ও ডিজিটাল পণ্য বিক্রেতা',
  ],
  [
    /^Complete website & private admin dashboard$/i,
    'সম্পূর্ণ ওয়েবসাইট ও প্রাইভেট অ্যাডমিন ড্যাশবোর্ড',
  ],
  [
    /^Private cloud database & file storage$/i,
    'প্রাইভেট ক্লাউড ডেটাবেজ ও ফাইল স্টোরেজ',
  ],
  [
    /^Free instant web link or custom domain support$/i,
    'ফ্রি ইনস্ট্যান্ট ওয়েব লিংক বা কাস্টম ডোমেইন সুবিধা',
  ],
  [
    /^Automatic security lock \(SSL\) & feature updates$/i,
    'স্বয়ংক্রিয় সিকিউরিটি লক (SSL) ও ফিচার আপডেট',
  ],
  [
    /^Managed hosting & private data isolation$/i,
    'পরিচালিত হোস্টিং ও প্রাইভেট ডেটা নিরাপত্তা',
  ],
  // buildAutoProductDetails — baseIncluded & linkFeature
  [
    /^Ready-to-use website or bot — hosted and managed for you$/i,
    'ব্যবহারের জন্য প্রস্তুত ওয়েবসাইট বা বট — হোস্টিং ও পরিচালনা সম্পূর্ণ আমাদের দায়িত্বে',
  ],
  [
    /^Private data storage & automatic security lock \(HTTPS\)$/i,
    'প্রাইভেট ডেটা স্টোরেজ ও স্বয়ংক্রিয় সিকিউরিটি লক (HTTPS)',
  ],
  [
    /^Automatic updates & zero server maintenance$/i,
    'স্বয়ংক্রিয় আপডেট ও কোনো সার্ভার রক্ষণাবেক্ষণের ঝামেলা নেই',
  ],
  // topup-buzz
  [
    /^Sell game top-ups, diamonds & gift cards online with automated checkout\.$/i,
    'অটোমেটেড চেকআউটসহ অনলাইনে গেম টপ-আপ, ডায়মন্ড ও গিফট কার্ড বিক্রি করুন।',
  ],
  [
    /^Clean game credit, diamond & digital voucher storefront$/i,
    'গেম ক্রেডিট, ডায়মন্ড ও ডিজিটাল ভাউচারের সুন্দর স্টোরফ্রন্ট',
  ],
  [
    /^Built-in bKash, Nagad, Rocket & USDT checkout$/i,
    'বিল্ট-ইন বিকাশ, নগদ, রকেট ও USDT পেমেন্ট সিস্টেম',
  ],
  [
    /^Live order queue, reseller pricing & profit summary$/i,
    'লাইভ অর্ডার তালিকা, রিসেলার প্রাইসিং ও লাভের হিসাব',
  ],
  [
    /^Game top-up & diamond shop owners$/i,
    'গেম টপ-আপ ও ডায়মন্ড শপের মালিক',
  ],
  [
    /^Digital voucher & gift card sellers$/i,
    'ডিজিটাল ভাউচার ও গিফট কার্ড বিক্রেতা',
  ],
  [
    /^Entrepreneurs launching a fast recharge business$/i,
    'দ্রুত রিচার্জ ব্যবসা শুরু করতে চাওয়া উদ্যোক্তা',
  ],
  // tele-group
  [
    /^Manage Telegram groups automatically with welcome messages & spam protection\.$/i,
    'স্বয়ংক্রিয় স্বাগত বার্তা ও স্প্যাম সুরক্ষাসহ টেলিগ্রাম গ্রুপ পরিচালনা করুন।',
  ],
  [
    /^Custom welcome cards, group rules & clickable buttons$/i,
    'কাস্টম ওয়েলকাম কার্ড, গ্রুপ নিয়মাবলি ও ক্লিকেবল বাটন',
  ],
  [
    /^Automatic spam, link blocking & flood protection$/i,
    'স্বয়ংক্রিয় স্প্যাম, লিংক ব্লকিং ও ফ্লাড সুরক্ষা',
  ],
  [
    /^Scheduled group announcements & admin controls$/i,
    'নির্ধারিত সময়ে গ্রুপ ঘোষণা ও অ্যাডমিন কন্ট্রোল',
  ],
  [
    /^Telegram community owners & group moderators$/i,
    'টেলিগ্রাম কমিউনিটি মালিক ও গ্রুপ মডারেটর',
  ],
  [
    /^Online course, crypto, or gaming communities$/i,
    'অনলাইন কোর্স, ক্রিপ্টো বা গেমিং কমিউনিটি',
  ],
  [
    /^Businesses running customer support groups$/i,
    'কাস্টমার সাপোর্ট গ্রুপ পরিচালনাকারী ব্যবসা',
  ],
  // telesync
  [
    /^Turn Telegram channels into a fast personal cloud drive & media library\.$/i,
    'টেলিগ্রাম চ্যানেলকে দ্রুত ব্যক্তিগত ক্লাউড ড্রাইভ ও মিডিয়া লাইব্রেরিতে রূপান্তর করুন।',
  ],
  [
    /^Organize files from Telegram channels into neat folders$/i,
    'টেলিগ্রাম চ্যানেলের ফাইলগুলোকে সুন্দর ফোল্ডারে সাজিয়ে রাখুন',
  ],
  [
    /^Fast online video & audio streaming with share links$/i,
    'শেয়ার লিংকসহ দ্রুত অনলাইন ভিডিও ও অডিও স্ট্রিমিং',
  ],
  [
    /^Instant search & private access controls$/i,
    'তাৎক্ষণিক সার্চ ও প্রাইভেট অ্যাক্সেস কন্ট্রোল',
  ],
  [
    /^Content creators & media communities$/i,
    'কন্টেন্ট ক্রিয়েটর ও মিডিয়া কমিউনিটি',
  ],
  [
    /^Teams sharing large videos, files & archives$/i,
    'বড় ভিডিও, ফাইল ও আর্কাইভ শেয়ার করা টিম',
  ],
  [
    /^Anyone wanting a simple personal file portal$/i,
    'যারা সহজ ব্যক্তিগত ফাইল পোর্টাল চান',
  ],
  // televault
  [
    /^Store and deliver license keys, digital files & private accounts safely\.$/i,
    'লাইসেন্স কী, ডিজিটাল ফাইল ও প্রাইভেট অ্যাকাউন্ট নিরাপদে সংরক্ষণ ও ডেলিভারি করুন।',
  ],
  [
    /^Safe storage for license keys, accounts & digital files$/i,
    'লাইসেন্স কী, অ্যাকাউন্ট ও ডিজিটাল ফাইলের নিরাপদ সংরক্ষণ',
  ],
  [
    /^One-time unlock links that protect against sharing$/i,
    'শেয়ারিং রোধে একবার ব্যবহারযোগ্য আনলক লিংক',
  ],
  [
    /^Instant Telegram notifications & low-stock alerts$/i,
    'তাৎক্ষণিক টেলিগ্রাম নোটিফিকেশন ও লো-স্টক অ্যালার্ট',
  ],
  [
    /^Software, script & license key sellers$/i,
    'সফটওয়্যার, স্ক্রিপ্ট ও লাইসেন্স কী বিক্রেতা',
  ],
  [
    /^Digital product creators selling private downloads$/i,
    'প্রাইভেট ডাউনলোড পণ্য বিক্রয়কারী ক্রিয়েটর',
  ],
  [
    /^Shops needing safe, instant digital delivery$/i,
    'নিরাপদ ও তাৎক্ষণিক ডিজিটাল ডেলিভারি প্রয়োজন এমন শপ',
  ],
  // teleshop
  [
    /^Sell digital products & subscriptions inside Telegram and on the web\.$/i,
    'টেলিগ্রাম ও ওয়েবসাইটে ডিজিটাল পণ্য এবং সাবস্ক্রিপশন বিক্রি করুন।',
  ],
  [
    /^Works inside Telegram Mini App and any web browser$/i,
    'টেলিগ্রাম মিনি অ্যাপ ও যেকোনো ওয়েব ব্রাউজারে চলে',
  ],
  [
    /^Automatic digital product & subscription delivery$/i,
    'স্বয়ংক্রিয় ডিজিটাল পণ্য ও সাবস্ক্রিপশন ডেলিভারি',
  ],
  [
    /^Easy bKash, Nagad, Rocket & crypto checkout$/i,
    'সহজ বিকাশ, নগদ, রকেট ও ক্রিপ্টো চেকআউট',
  ],
  [
    /^Digital store owners selling directly to Telegram users$/i,
    'টেলিগ্রাম ব্যবহারকারীদের কাছে সরাসরি পণ্য বিক্রেতা',
  ],
  [
    /^Subscription & membership sellers$/i,
    'সাবস্ক্রিপশন ও মেম্বারশিপ বিক্রেতা',
  ],
  [
    /^Small online shops wanting instant checkout$/i,
    'তাৎক্ষণিক চেকআউট সুবিধা চান এমন ছোট অনলাইন শপ',
  ],
  // takapulse / payment
  [
    /^Accept mobile wallet & crypto payments with automatic verification\.$/i,
    'স্বয়ংক্রিয় যাচাইসহ মোবাইল ওয়ালেট ও ক্রিপ্টো পেমেন্ট গ্রহণ করুন।',
  ],
  [
    /^Clean branded checkout pages for your customers$/i,
    'ক্রেতাদের জন্য পরিচ্ছন্ন ব্র্যান্ডেড চেকআউট পেজ',
  ],
  [
    /^Automatic mobile wallet & Transaction ID verification$/i,
    'স্বয়ংক্রিয় মোবাইল ওয়ালেট ও TrxID যাচাই',
  ],
  [
    /^Live payment history & duplicate-payment protection$/i,
    'লাইভ পেমেন্ট হিস্ট্রি ও ডুপ্লিকেট পেমেন্ট সুরক্ষা',
  ],
  [
    /^Online merchants & digital shop owners$/i,
    'অনলাইন ব্যবসায়ী ও ডিজিটাল শপ মালিক',
  ],
  [
    /^Freelancers & service agencies collecting payments$/i,
    'পেমেন্ট সংগ্রহকারী ফ্রিল্যান্সার ও সার্ভিস এজেন্সি',
  ],
  [
    /^Multi-store brands needing one central checkout$/i,
    'একক চেকআউট সিস্টেম প্রয়োজন এমন মাল্টি-স্টোর ব্র্যান্ড',
  ],
  // smm
  [
    /^Launch your own automated social media marketing & follower service panel\.$/i,
    'আপনার নিজস্ব স্বয়ংক্রিয় সোশ্যাল মিডিয়া মার্কেটিং সার্ভিস প্যানেল চালু করুন।',
  ],
  [
    /^Automatic service syncing & live order status updates$/i,
    'স্বয়ংক্রিয় সার্ভিস সিঙ্ক ও লাইভ অর্ডার স্ট্যাটাস আপডেট',
  ],
  [
    /^Set your own profit margins & service categories$/i,
    'নিজের পছন্দমতো লাভের হার ও সার্ভিস ক্যাটাগরি সেট করুন',
  ],
  [
    /^Customer wallet balance & instant order history$/i,
    'কাস্টমার ওয়ালেট ব্যালেন্স ও তাৎক্ষণিক অর্ডার হিস্ট্রি',
  ],
  [
    /^Social media marketing agencies & resellers$/i,
    'এসএমএম এজেন্সি ও রিসেলার',
  ],
  [
    /^Digital service freelancers selling growth packages$/i,
    'গ্রোথ প্যাকেজ বিক্রয়কারী ডিজিটাল ফ্রিল্যান্সার',
  ],
  [
    /^Entrepreneurs starting an automated SMM business$/i,
    'অটোমেটেড এসএমএম ব্যবসা শুরু করা উদ্যোক্তা',
  ],
  // generic / bot fallback
  [
    /^Always-online Telegram bot with an easy web control panel\.$/i,
    'সহজ ওয়েব কন্ট্রোল প্যানেলসহ সবসময় অনলাইন টেলিগ্রাম বট।',
  ],
  [
    /^Private website & admin dashboard ready in minutes$/i,
    'কয়েক মিনিটেই প্রাইভেট ওয়েবসাইট ও অ্যাডমিন ড্যাশবোর্ড প্রস্তুত',
  ],
  [
    /^Fast global loading with automatic security lock \(SSL\)$/i,
    'স্বয়ংক্রিয় সিকিউরিটি লক (SSL) সহ দ্রুত গ্লোবাল লোডিং',
  ],
  [
    /^Automatic future updates that keep your data safe$/i,
    'ডেটা সুরক্ষিত রেখে স্বয়ংক্রিয় পরবর্তী আপডেট',
  ],
  [
    /^Business owners launching quickly without hiring developers$/i,
    'ডেভেলপার ছাড়াই দ্রুত ব্যবসা শুরু করতে চাওয়া উদ্যোক্তা',
  ],
  [
    /^Creators & sellers wanting a reliable online storefront$/i,
    'নির্ভরযোগ্য অনলাইন স্টোর চান এমন ক্রিয়েটর ও বিক্রেতা',
  ],
  [
    /^Anyone looking for a hassle-free ready website$/i,
    'ঝামেলামুক্ত রেডি ওয়েবসাইট খুঁজছেন এমন যেকোনো ব্যক্তি',
  ],
];

const PHRASE_REPLACEMENTS_BN: Array<[RegExp, string]> = [
  [/\bTelegram Mini App\b/gi, 'টেলিগ্রাম মিনি অ্যাপ'],
  [/\bTelegram Bot\b/gi, 'টেলিগ্রাম বট'],
  [/\bGaming Top-Up\b/gi, 'গেমিং টপ-আপ'],
  [/\bTop-Up Store\b/gi, 'টপ-আপ স্টোর'],
  [/\bOnline Storefront\b/gi, 'অনলাইন স্টোরফ্রন্ট'],
  [/\bOnline Shop\b/gi, 'অনলাইন শপ'],
  [/\bPayment Gateway\b/gi, 'পেমেন্ট গেটওয়ে'],
  [/\bAdmin Dashboard\b/gi, 'অ্যাডমিন ড্যাশবোর্ড'],
  [/\bAdmin Panel\b/gi, 'অ্যাডমিন প্যানেল'],
  [/\bCustom Domain\b/gi, 'কাস্টম ডোমেইন'],
  [/\bFree Subdomain\b/gi, 'ফ্রি সাবডোমেইন'],
  [/\bLive Demo\b/gi, 'লাইভ ডেমো'],
  [/\bInstant Checkout\b/gi, 'তাৎক্ষণিক চেকআউট'],
  [/\bAutomatic Updates\b/gi, 'স্বয়ংক্রিয় আপডেট'],
  [/\bAuto SSL\b/gi, 'স্বয়ংক্রিয় SSL'],
  [/\bDigital Vault\b/gi, 'ডিজিটাল ভল্ট'],
  [/\bSMM Panel\b/gi, 'এসএমএম প্যানেল'],
  [/\bCloud Storage\b/gi, 'ক্লাউড স্টোরেজ'],
  [/\bNo coding needed\b/gi, 'কোনো কোডিং ছাড়াই'],
  [/\bReady to launch\b/gi, 'চালুর জন্য সম্পূর্ণ প্রস্তুত'],
  [/\bbKash\b/gi, 'বিকাশ'],
  [/\bNagad\b/gi, 'নগদ'],
  [/\bRocket\b/gi, 'রকেট'],
];

/**
 * Translates dynamic catalog copy (product taglines, descriptions, feature bullets,
 * audience & inclusion lines) cleanly into natural Bangla when `locale === 'bn'`.
 */
export function translateDynamicProductText(text: string, locale: AppLocale): string {
  const clean = text.trim();
  if (!clean || locale === 'en') return text;

  for (const [pattern, bn] of EXACT_DYNAMIC_PHRASES_BN) {
    if (pattern.test(clean)) {
      return bn;
    }
  }

  // Dynamic root-domain link phrases from buildAutoProductDetails
  const freeIncMatch = clean.match(/^Free instant \*\.([^\s]+) web link included$/i);
  if (freeIncMatch) {
    return `ফ্রি ইনস্ট্যান্ট *.${freeIncMatch[1]} ওয়েব লিংক অন্তর্ভুক্ত`;
  }
  const freeNoCostMatch = clean.match(
    /^Free instant \*\.([^\s]+) web link \(no extra domain cost\)$/i
  );
  if (freeNoCostMatch) {
    return `ফ্রি ইনস্ট্যান্ট *.${freeNoCostMatch[1]} ওয়েব লিংক (বাড়তি ডোমেইন খরচ নেই)`;
  }
  const ownOrFreeMatch = clean.match(
    /^Works with your own domain or free \*\.([^\s]+) link$/i
  );
  if (ownOrFreeMatch) {
    return `নিজের ডোমেইন অথবা ফ্রি *.${ownOrFreeMatch[1]} লিংকে চলবে`;
  }
  const easyConnectMatch = clean.match(
    /^Free \*\.([^\s]+) link or easy connection for your own domain$/i
  );
  if (easyConnectMatch) {
    return `ফ্রি *.${easyConnectMatch[1]} লিংক অথবা নিজের ডোমেইন সহজে যুক্ত করার সুবিধা`;
  }

  // Handle auto-generated full descriptions from `buildAutoProductDetails`
  const autoStoreMatch = clean.match(
    /^(.+?) is a complete ready-to-launch online storefront and management platform\./i
  );
  if (autoStoreMatch) {
    const appName = autoStoreMatch[1].trim();
    return `${appName} একটি সম্পূর্ণ রেডি-টু-লঞ্চ অনলাইন স্টোরফ্রন্ট ও ম্যানেজমেন্ট প্ল্যাটফর্ম। এটি আপনার ব্র্যান্ডে তাৎক্ষণিকভাবে চালু হয় এবং নিজের প্রাইভেট অ্যাডমিন প্যানেল, সহজ পেমেন্ট (বিকাশ, নগদ, রকেট) এবং স্বয়ংক্রিয় SSL নিরাপত্তাসহ আসে।`;
  }

  const autoBotMatch = clean.match(
    /^(.+?) is a ready-to-use Telegram bot and automated web platform\./i
  );
  if (autoBotMatch) {
    const appName = autoBotMatch[1].trim();
    return `${appName} একটি ব্যবহারের জন্য প্রস্তুত টেলিগ্রাম বট ও স্বয়ংক্রিয় ওয়েব প্ল্যাটফর্ম। কোনো সার্ভার বা কোডিং ঝামেলা ছাড়াই অর্ডার, ক্রেতা এবং পেমেন্ট সরাসরি আপনার প্রাইভেট ড্যাশবোর্ড থেকে পরিচালনা করতে পারবেন।`;
  }

  const autoTopupMatch = clean.match(
    /^(.+?) gives you a complete ready-made store to sell game credits/i
  );
  if (autoTopupMatch) {
    const appName = autoTopupMatch[1].trim();
    return `${appName} আপনাকে গেম ক্রেডিট, ডায়মন্ড, ভাউচার ও মোবাইল টপ-আপ বিক্রির একটি সম্পূর্ণ রেডি স্টোর দেয়। ক্রেতারা বিকাশ, নগদ, রকেট বা USDT-তে সহজে পেমেন্ট ও লাইভ অর্ডার ট্র্যাক করতে পারবেন এবং আপনি ড্যাশবোর্ড থেকে দাম ও লাভ পরিচালনা করতে পারবেন।`;
  }

  const autoVaultMatch = clean.match(
    /^(.+?) is a private digital locker and automated delivery system\./i
  );
  if (autoVaultMatch) {
    const appName = autoVaultMatch[1].trim();
    return `${appName} একটি প্রাইভেট ডিজিটাল লকার ও স্বয়ংক্রিয় ডেলিভারি সিস্টেম। সফটওয়্যার লাইসেন্স কী, ডিজিটাল ডাউনলোড ও ভিআইপি অ্যাক্সেস নিরাপদে রেখে একবার ব্যবহারযোগ্য লিংকের মাধ্যমে সাথে সাথে ডেলিভারি করুন।`;
  }

  const autoShopMatch = clean.match(
    /^(.+?) gives you both a Telegram Mini App and a full web shop/i
  );
  if (autoShopMatch) {
    const appName = autoShopMatch[1].trim();
    return `${appName} আপনাকে একইসাথে টেলিগ্রাম মিনি অ্যাপ ও একটি সম্পূর্ণ ওয়েব শপ দেয়। পণ্য ক্যাটালগ পরিচালনা করুন, মোবাইল ওয়ালেট বা ক্রিপ্টো পেমেন্ট গ্রহণ করুন এবং সাথে সাথে অর্ডার রসিদ পাঠান।`;
  }

  const autoGenericMatch = clean.match(
    /^(.+?) is a complete, ready-to-run website or web app/i
  );
  if (autoGenericMatch) {
    const appName = autoGenericMatch[1].trim();
    return `${appName} আপনার নিজস্ব প্রাইভেট লিংকে চালুর জন্য প্রস্তুত একটি সম্পূর্ণ ওয়েবসাইট বা ওয়েব অ্যাপ। হোস্টিং, HTTPS নিরাপত্তা ও পরবর্তী আপডেট স্বয়ংক্রিয়ভাবে পরিচালিত হয়।`;
  }

  let translated = clean;
  for (const [pattern, bn] of PHRASE_REPLACEMENTS_BN) {
    translated = translated.replace(pattern, bn);
  }
  return translated;
}

export function readStoredLocale(): AppLocale {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(LOCALE_STORAGE_KEY) : null;
    if (stored === 'bn' || stored === 'en') return stored;
  } catch {
    // Ignore storage access errors
  }
  return 'en';
}

export function writeStoredLocale(locale: AppLocale): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage access errors
  }
}
