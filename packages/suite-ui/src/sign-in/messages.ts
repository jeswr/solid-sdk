// AUTHORED-BY Claude Opus 5.6
"use client";
import { createI18n, type PartialCatalog, type Translator } from "@jeswr/suite-i18n";
import { useLocale } from "@jeswr/suite-i18n/react";
import { useMemo } from "react";

/** The sign-in pages' words for people who don't have an account, or don't know what one is. */
const en = {
  accountId: "Account ID",
  accountIdHint: "The web address your provider gave you, also called a WebID.",
  accountIdForm: "Sign in with your account ID",
  accountIdQuestion: "What is an account ID?",
  accountIdDescription:
    "Your account ID is a web address that identifies you. Your provider gave you one when you made your account. You can sign in by choosing your provider instead.",
  notAnEmail: "This needs your account ID, not your email. Choose your provider below.",
  demoHint: "Look around with made-up things. You don't need an account.",
  getAccount: "To keep your own things, get an account from a provider, then sign in here:",
  newTab: "opens in a new tab",
  signUpTitle: "Get an account",
  signUpHelp:
    "Solid Suite doesn't make accounts itself. A provider keeps your things for you, and you can move to another one later. Choose one, make an account on its website, then come back and sign in.",
  signUpDemo: "Not ready to choose? Try the demo first.",
  haveAccount: "I have an account",
  "issuer-not-authorized":
    "That account doesn't trust this provider. Try your own provider or your account ID.",
  "ambiguous-issuer":
    "Your account ID lists several providers. Enter your provider's address to continue.",
  "session-elsewhere":
    "Another account is still signed in on this browser. Sign in with that account's ID, or sign out of it in the tab that uses it.",
  "invalid-identity":
    "This account needs an account ID and one place to keep its files to use Solid Suite.",
} as const;

const catalogs: Readonly<Record<string, PartialCatalog<typeof en>>> = {
  de: {
    accountId: "Konto-ID",
    accountIdHint: "Die Webadresse von deinem Anbieter, auch WebID genannt.",
    accountIdForm: "Mit deiner Konto-ID anmelden",
    accountIdQuestion: "Was ist eine Konto-ID?",
    accountIdDescription:
      "Deine Konto-ID ist eine Webadresse, die dich identifiziert. Du hast sie von deinem Anbieter bekommen, als du dein Konto erstellt hast. Du kannst dich stattdessen auch über deinen Anbieter anmelden.",
    notAnEmail:
      "Hier brauchst du deine Konto-ID, nicht deine E-Mail-Adresse. Wähle unten deinen Anbieter.",
    demoHint: "Sieh dich mit erfundenen Daten um. Du brauchst kein Konto.",
    getAccount:
      "Um eigene Daten zu speichern, hol dir ein Konto bei einem Anbieter und melde dich dann hier an:",
    newTab: "öffnet in einem neuen Tab",
    signUpTitle: "Konto holen",
    signUpHelp:
      "Solid Suite erstellt selbst keine Konten. Ein Anbieter bewahrt deine Daten für dich auf, und du kannst später zu einem anderen wechseln. Wähle einen aus, erstelle auf seiner Website ein Konto, komm dann zurück und melde dich an.",
    signUpDemo: "Noch unentschlossen? Probiere zuerst die Demo aus.",
    haveAccount: "Ich habe ein Konto",
    "issuer-not-authorized":
      "Dieses Konto vertraut diesem Anbieter nicht. Versuche es mit deinem eigenen Anbieter oder deiner Konto-ID.",
    "ambiguous-issuer":
      "Deine Konto-ID nennt mehrere Anbieter. Gib die Adresse deines Anbieters ein, um fortzufahren.",
    "session-elsewhere":
      "In diesem Browser ist noch ein anderes Konto angemeldet. Melde dich mit der ID dieses Kontos an oder melde es in dem Tab ab, der es verwendet.",
    "invalid-identity":
      "Dieses Konto braucht eine Konto-ID und einen Speicherort für seine Dateien, um Solid Suite zu nutzen.",
  },
  es: {
    accountId: "ID de cuenta",
    accountIdHint: "La dirección web que te dio tu proveedor, también llamada WebID.",
    accountIdForm: "Inicia sesión con tu ID de cuenta",
    accountIdQuestion: "¿Qué es un ID de cuenta?",
    accountIdDescription:
      "Tu ID de cuenta es una dirección web que te identifica. Tu proveedor te dio uno cuando creaste tu cuenta. También puedes iniciar sesión eligiendo tu proveedor.",
    notAnEmail:
      "Aquí necesitas tu ID de cuenta, no tu correo electrónico. Elige tu proveedor abajo.",
    demoHint: "Echa un vistazo con datos inventados. No necesitas una cuenta.",
    getAccount:
      "Para guardar tus propias cosas, consigue una cuenta con un proveedor y luego inicia sesión aquí:",
    newTab: "se abre en una pestaña nueva",
    signUpTitle: "Consigue una cuenta",
    signUpHelp:
      "Solid Suite no crea cuentas. Un proveedor guarda tus cosas por ti, y puedes cambiar a otro más adelante. Elige uno, crea una cuenta en su sitio web y vuelve para iniciar sesión.",
    signUpDemo: "¿Aún no lo tienes claro? Prueba primero la demo.",
    haveAccount: "Tengo una cuenta",
    "issuer-not-authorized":
      "Esa cuenta no confía en este proveedor. Prueba con tu propio proveedor o tu ID de cuenta.",
    "ambiguous-issuer":
      "Tu ID de cuenta indica varios proveedores. Escribe la dirección de tu proveedor para continuar.",
    "session-elsewhere":
      "Otra cuenta sigue abierta en este navegador. Inicia sesión con el ID de esa cuenta o ciérrala en la pestaña que la usa.",
    "invalid-identity":
      "Esta cuenta necesita un ID de cuenta y un lugar donde guardar sus archivos para usar Solid Suite.",
  },
  fr: {
    accountId: "Identifiant de compte",
    accountIdHint: "L'adresse web donnée par votre fournisseur, aussi appelée WebID.",
    accountIdForm: "Se connecter avec votre identifiant de compte",
    accountIdQuestion: "Qu'est-ce qu'un identifiant de compte ?",
    accountIdDescription:
      "Votre identifiant de compte est une adresse web qui vous identifie. Votre fournisseur vous l'a donné à la création de votre compte. Vous pouvez aussi vous connecter en choisissant votre fournisseur.",
    notAnEmail:
      "Il faut ici votre identifiant de compte, pas votre e-mail. Choisissez votre fournisseur ci-dessous.",
    demoHint: "Découvrez l'application avec des données inventées. Aucun compte n'est nécessaire.",
    getAccount:
      "Pour garder vos propres données, créez un compte chez un fournisseur, puis connectez-vous ici :",
    newTab: "s'ouvre dans un nouvel onglet",
    signUpTitle: "Obtenir un compte",
    signUpHelp:
      "Solid Suite ne crée pas de comptes. Un fournisseur garde vos données pour vous, et vous pourrez en changer plus tard. Choisissez-en un, créez un compte sur son site, puis revenez vous connecter.",
    signUpDemo: "Pas encore décidé ? Essayez d'abord la démo.",
    haveAccount: "J'ai un compte",
    "issuer-not-authorized":
      "Ce compte ne fait pas confiance à ce fournisseur. Essayez votre propre fournisseur ou votre identifiant de compte.",
    "ambiguous-issuer":
      "Votre identifiant de compte indique plusieurs fournisseurs. Saisissez l'adresse de votre fournisseur pour continuer.",
    "session-elsewhere":
      "Un autre compte est encore connecté dans ce navigateur. Connectez-vous avec l'identifiant de ce compte, ou déconnectez-le dans l'onglet qui l'utilise.",
    "invalid-identity":
      "Pour utiliser Solid Suite, ce compte a besoin d'un identifiant et d'un emplacement pour ses fichiers.",
  },
  pt: {
    accountId: "ID da conta",
    accountIdHint: "O endereço web que o seu provedor lhe deu, também chamado WebID.",
    accountIdForm: "Entrar com o ID da sua conta",
    accountIdQuestion: "O que é um ID da conta?",
    accountIdDescription:
      "O ID da conta é um endereço web que identifica você. O seu provedor lhe deu um quando você criou a conta. Você também pode entrar escolhendo o seu provedor.",
    notAnEmail: "Aqui é preciso o ID da sua conta, não o e-mail. Escolha o seu provedor abaixo.",
    demoHint: "Explore com dados inventados. Você não precisa de uma conta.",
    getAccount:
      "Para guardar as suas próprias coisas, crie uma conta em um provedor e depois entre aqui:",
    newTab: "abre em uma nova aba",
    signUpTitle: "Obter uma conta",
    signUpHelp:
      "O Solid Suite não cria contas. Um provedor guarda as suas coisas para você, e você pode mudar para outro mais tarde. Escolha um, crie uma conta no site dele e volte para entrar.",
    signUpDemo: "Ainda não decidiu? Experimente primeiro a demonstração.",
    haveAccount: "Tenho uma conta",
    "issuer-not-authorized":
      "Essa conta não confia neste provedor. Tente o seu próprio provedor ou o ID da sua conta.",
    "ambiguous-issuer":
      "O ID da sua conta indica vários provedores. Digite o endereço do seu provedor para continuar.",
    "session-elsewhere":
      "Outra conta ainda está aberta neste navegador. Entre com o ID dessa conta ou saia dela na aba que a usa.",
    "invalid-identity":
      "Para usar o Solid Suite, esta conta precisa de um ID e de um lugar para guardar os arquivos.",
  },
  ar: {
    accountId: "معرّف الحساب",
    accountIdHint: "عنوان الويب الذي أعطاك إياه مزوّدك، ويُسمّى أيضًا WebID.",
    accountIdForm: "تسجيل الدخول بمعرّف حسابك",
    accountIdQuestion: "ما هو معرّف الحساب؟",
    accountIdDescription:
      "معرّف حسابك هو عنوان ويب يحدّد هويتك. أعطاك إياه مزوّدك عند إنشاء حسابك. يمكنك أيضًا تسجيل الدخول باختيار مزوّدك.",
    notAnEmail: "المطلوب هنا معرّف حسابك، وليس بريدك الإلكتروني. اختر مزوّدك أدناه.",
    demoHint: "تجوّل في التطبيق ببيانات غير حقيقية. لا تحتاج إلى حساب.",
    getAccount: "لحفظ بياناتك الخاصة، أنشئ حسابًا لدى أحد المزوّدين، ثم سجّل الدخول هنا:",
    newTab: "يفتح في علامة تبويب جديدة",
    signUpTitle: "الحصول على حساب",
    signUpHelp:
      "لا ينشئ Solid Suite الحسابات بنفسه. يحفظ المزوّد بياناتك نيابةً عنك، ويمكنك الانتقال إلى مزوّد آخر لاحقًا. اختر مزوّدًا، وأنشئ حسابًا على موقعه، ثم عُد وسجّل الدخول.",
    signUpDemo: "لم تقرّر بعد؟ جرّب النسخة التجريبية أولًا.",
    haveAccount: "لديّ حساب",
    "issuer-not-authorized": "هذا الحساب لا يثق بهذا المزوّد. جرّب مزوّدك الخاص أو معرّف حسابك.",
    "ambiguous-issuer": "يذكر معرّف حسابك عدة مزوّدين. أدخل عنوان مزوّدك للمتابعة.",
    "session-elsewhere":
      "لا يزال حساب آخر مسجّلًا في هذا المتصفح. سجّل الدخول بمعرّف ذلك الحساب، أو سجّل الخروج منه في علامة التبويب التي تستخدمه.",
    "invalid-identity":
      "يحتاج هذا الحساب إلى معرّف حساب ومكان واحد لحفظ ملفاته لاستخدام Solid Suite.",
  },
};

export function useSignInText(): Translator<typeof en> {
  const locale = useLocale();
  return useMemo(() => createI18n({ english: en, catalogs, locale }).t, [locale]);
}
