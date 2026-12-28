// AUTHORED-BY GPT-6.3 Astra
import type { PageCatalogs } from "@/lib/page-text";

const english = {
  title: "How your data is stored",
  intro: "Solid Suite keeps your things in a pod: your own space with the provider you choose.",
  where: "Where your data lives",
  storage:
    "Your documents, files, tasks and settings are saved in your pod, with your provider. Solid Suite doesn't keep its own copy on a server.",
  who: "Who can see it",
  access:
    "Only you, until you share something. Apps and people ask before they read your data, and you can take access away at any time.",
  device: "On this device",
  offline:
    "To work offline and open quickly, Solid Suite keeps copies of recent items in this browser. You can clear them in Settings, under Offline.",
  outside: "What leaves your pod and device",
  tracking:
    "Solid Suite has no advertising and no usage tracking. Besides your provider, it talks to others when you use one of these:",
  people:
    "Other people: when you share, chat, invite someone or open what they shared, your device talks to their provider, and they see your account's address.",
  feedback:
    "Feedback: your answers and any voice recording, the app version, your browser type, and a name and email address if you give them, go to the Solid Suite team when you press Submit. If you choose the guided interview, each answer also goes to Anthropic, whose AI writes the next question. The page says so before you start.",
  notifications:
    "Notifications: if you turn them on, a relay learns your account's address, which parts of your pod to watch, and how to reach this device through Google or Apple. Turning them off ends that.",
  services:
    "Connected services: when you connect a service such as GitHub or Spotify, your device talks to that service, and its own privacy notice applies.",
  terms: "Your provider's terms",
  provider:
    "Your provider runs the computers your pod is stored on. Their terms and privacy notice say how they look after it and how to move or delete your account.",
  back: "Back to creating your account",
} as const;
export const privacyText = {
  english,
  catalogs: {
    es: {
      title: "Cómo se guardan tus datos",
      intro:
        "Solid Suite guarda tus cosas en un pod, tu espacio personal con el proveedor que elijas.",
      where: "Dónde están tus datos",
      storage:
        "Tus documentos, archivos, tareas y ajustes se guardan en tu pod, con tu proveedor. Solid Suite no guarda una copia propia en un servidor.",
      who: "Quién puede verlos",
      access:
        "Solo tú, hasta que compartas algo. Las aplicaciones y las personas piden permiso antes de leer tus datos. Puedes retirar el acceso en cualquier momento.",
      device: "En este dispositivo",
      offline:
        "Para funcionar sin conexión y abrirse rápido, Solid Suite guarda copias de elementos recientes en este navegador. Puedes borrarlas en Ajustes, en Sin conexión.",
      outside: "Qué sale de tu pod y tu dispositivo",
      tracking:
        "Solid Suite no muestra anuncios ni rastrea tu uso. Además de tu proveedor, se comunica con otros en estos casos.",
      people:
        "Al compartir, chatear, invitar a alguien o abrir algo que te hayan compartido, tu dispositivo se comunica con el proveedor de la otra persona. Esa persona ve la dirección de tu cuenta.",
      feedback:
        "Al enviar comentarios, el equipo de Solid Suite recibe tus respuestas, grabaciones de voz, versión de la aplicación, tipo de navegador y, si los das, nombre y correo. En la entrevista guiada, cada respuesta también se envía a Anthropic. Su IA escribe la siguiente pregunta. La página te avisa antes de empezar.",
      notifications:
        "Al activar las notificaciones, un servicio intermediario conoce la dirección de tu cuenta, qué partes del pod vigilar y cómo contactar con este dispositivo a través de Google o Apple. Esto termina al desactivarlas.",
      services:
        "Cuando conectas un servicio como GitHub o Spotify, tu dispositivo se comunica con ese servicio y se aplica su aviso de privacidad.",
      terms: "Condiciones de tu proveedor",
      provider:
        "El proveedor gestiona los equipos donde se guarda tu pod. Sus condiciones y aviso de privacidad explican cómo lo cuida y cómo trasladar o eliminar tu cuenta.",
      back: "Volver a crear tu cuenta",
    },
    fr: {
      title: "Comment vos données sont stockées",
      intro:
        "Solid Suite conserve vos données dans un pod, votre espace chez le fournisseur de votre choix.",
      where: "Où sont vos données",
      storage:
        "Vos documents, fichiers, tâches et réglages sont dans votre pod chez votre fournisseur. Solid Suite ne garde pas sa propre copie sur un serveur.",
      who: "Qui peut les voir",
      access:
        "Vous seul, tant que vous ne partagez rien. Les applications et les personnes demandent votre accord avant de lire vos données. Vous pouvez retirer l’accès à tout moment.",
      device: "Sur cet appareil",
      offline:
        "Pour fonctionner hors ligne et s’ouvrir rapidement, Solid Suite conserve des copies des éléments récents dans ce navigateur. Vous pouvez les effacer dans Paramètres, sous Hors ligne.",
      outside: "Ce qui quitte votre pod et votre appareil",
      tracking:
        "Solid Suite ne diffuse aucune publicité et ne suit pas votre utilisation. En plus de votre fournisseur, d’autres services sont contactés dans les cas suivants.",
      people:
        "Quand vous partagez, discutez, invitez quelqu’un ou ouvrez un élément partagé, votre appareil contacte le fournisseur de l’autre personne. Elle voit l’adresse de votre compte.",
      feedback:
        "Quand vous envoyez votre avis, l’équipe Solid Suite reçoit vos réponses, les enregistrements vocaux, la version de l’application, le type de navigateur et, si vous les donnez, vos nom et adresse e-mail. Dans l’entretien guidé, chaque réponse va aussi à Anthropic. Son IA rédige la question suivante. La page vous prévient avant de commencer.",
      notifications:
        "Si vous activez les notifications, un relais connaît l’adresse du compte, les parties du pod à surveiller et le moyen de joindre cet appareil via Google ou Apple. Cela prend fin quand vous les désactivez.",
      services:
        "Lorsque vous connectez un service comme GitHub ou Spotify, votre appareil communique avec ce service. Sa politique de confidentialité s’applique.",
      terms: "Conditions de votre fournisseur",
      provider:
        "Votre fournisseur gère les ordinateurs qui stockent votre pod. Ses conditions et sa politique de confidentialité expliquent comment il le protège et comment transférer ou supprimer votre compte.",
      back: "Revenir à la création du compte",
    },
    de: {
      title: "Wie deine Daten gespeichert werden",
      intro:
        "Solid Suite speichert deine Daten in einem Pod. Das ist dein eigener Speicher bei einem Anbieter deiner Wahl.",
      where: "Wo deine Daten liegen",
      storage:
        "Dokumente, Dateien, Aufgaben und Einstellungen liegen in deinem Pod bei deinem Anbieter. Solid Suite behält keine eigene Kopie auf einem Server.",
      who: "Wer deine Daten sehen kann",
      access:
        "Nur du, bis du etwas teilst. Apps und Personen fragen, bevor sie deine Daten lesen. Du kannst den Zugriff jederzeit entziehen.",
      device: "Auf diesem Gerät",
      offline:
        "Damit Solid Suite offline funktioniert und schnell startet, bleiben Kopien der letzten Einträge in diesem Browser. Unter Offline in den Einstellungen kannst du sie löschen.",
      outside: "Was deinen Pod und dein Gerät verlässt",
      tracking:
        "Solid Suite zeigt keine Werbung und verfolgt deine Nutzung nicht. In den folgenden Fällen gibt es neben deinem Anbieter weitere Kontakte.",
      people:
        "Wenn du etwas teilst, chattest, jemanden einlädst oder geteilte Inhalte öffnest, nimmt dein Gerät Kontakt zum Anbieter der anderen Person auf. Sie sieht die Adresse deines Kontos.",
      feedback:
        "Wenn du Feedback absendest, erhält das Team von Solid Suite deine Antworten, Sprachaufnahmen, App-Version und Browserart sowie Name und E-Mail-Adresse, falls du sie angibst. Beim geführten Interview geht jede Antwort auch an Anthropic. Dessen KI schreibt die nächste Frage. Darauf weist die Seite vor dem Start hin.",
      notifications:
        "Schaltest du Mitteilungen ein, erfährt ein Vermittlungsdienst deine Kontoadresse, welche Teile des Pods er beobachten soll und wie er das Gerät über Google oder Apple erreicht. Das endet beim Ausschalten.",
      services:
        "Wenn du einen Dienst wie GitHub oder Spotify verbindest, kommuniziert dein Gerät mit ihm. Es gelten seine Datenschutzhinweise.",
      terms: "Bedingungen deines Anbieters",
      provider:
        "Dein Anbieter betreibt die Rechner, auf denen dein Pod liegt. Seine Bedingungen und Datenschutzhinweise erklären den Umgang mit deinem Pod und wie du dein Konto umziehst oder löschst.",
      back: "Zurück zur Kontoerstellung",
    },
    pt: {
      title: "Como são guardados os seus dados",
      intro:
        "O Solid Suite guarda os seus dados num pod, um espaço seu no fornecedor que escolher.",
      where: "Onde ficam os seus dados",
      storage:
        "O fornecedor guarda os documentos, ficheiros, tarefas e definições no seu pod. O Solid Suite não mantém uma cópia própria num servidor.",
      who: "Quem pode ver os dados",
      access:
        "Só o titular da conta até partilhar algo. As aplicações e as pessoas pedem autorização antes de ler os seus dados. Pode retirar o acesso a qualquer momento.",
      device: "Neste dispositivo",
      offline:
        "Para funcionar sem ligação e abrir depressa, o Solid Suite guarda cópias dos itens recentes neste navegador. Pode apagá-las em Definições, na secção Sem ligação.",
      outside: "O que sai do pod e do dispositivo",
      tracking:
        "O Solid Suite não mostra publicidade nem acompanha a sua utilização. Além do fornecedor, comunica com terceiros nos casos seguintes.",
      people:
        "Quando partilha algo, conversa, convida alguém ou abre uma partilha, o dispositivo contacta o fornecedor da outra pessoa. Essa pessoa vê o endereço da sua conta.",
      feedback:
        "Ao enviar comentários, a equipa do Solid Suite recebe respostas, gravações de voz, versão da aplicação, tipo de navegador e, se os indicar, nome e email. Na entrevista guiada cada resposta segue também para a Anthropic. A sua IA escreve a pergunta seguinte. A página avisa antes de começar.",
      notifications:
        "Se ativar as notificações, um serviço intermediário recebe o endereço da conta, as partes do pod a verificar e como contactar o dispositivo através da Google ou da Apple. Isto termina ao desativá-las.",
      services:
        "Ao ligar um serviço como GitHub ou Spotify, o dispositivo comunica com esse serviço e aplica-se o respetivo aviso de privacidade.",
      terms: "Condições do fornecedor",
      provider:
        "O fornecedor gere os computadores que guardam o pod. As condições e o aviso de privacidade explicam como cuida dele e como transferir ou eliminar a conta.",
      back: "Voltar à criação da conta",
    },
    ar: {
      title: "طريقة حفظ بياناتك",
      intro: "يحفظ Solid Suite بياناتك في مساحة خاصة بك تسمى «بود» لدى مزوّد تختاره.",
      where: "أين توجد بياناتك",
      storage:
        "تُحفظ مستنداتك وملفاتك ومهامك وإعداداتك في مساحتك لدى مزوّد الخدمة. لا يحتفظ Solid Suite بنسخة خاصة به على خادم.",
      who: "من يرى بياناتك",
      access:
        "أنت وحدك حتى تشارك شيئًا. تطلب التطبيقات والأشخاص إذنك قبل قراءة بياناتك. يمكنك سحب الإذن في أي وقت.",
      device: "على هذا الجهاز",
      offline:
        "يحفظ Solid Suite نسخًا من العناصر الأخيرة في هذا المتصفح ليعمل دون اتصال ويفتح بسرعة. يمكنك مسحها من قسم «دون اتصال» في الإعدادات.",
      outside: "ما الذي يغادر مساحتك وجهازك",
      tracking:
        "لا يعرض Solid Suite إعلانات ولا يتتبّع استخدامك. إلى جانب مزوّد الخدمة، يتصل بجهات أخرى في الحالات التالية.",
      people:
        "عندما تشارك شيئًا أو تدردش أو تدعو شخصًا أو تفتح ما شاركه معك، يتصل جهازك بمزوّد خدمته ويرى ذلك الشخص عنوان حسابك.",
      feedback:
        "عند إرسال ملاحظاتك يتلقّى فريق Solid Suite إجاباتك وأي تسجيل صوتي وإصدار التطبيق ونوع المتصفح واسمك وبريدك إن أدخلتهما. في المقابلة الإرشادية تُرسل كل إجابة أيضًا إلى Anthropic ليكتب الذكاء الاصطناعي السؤال التالي. توضح لك الصفحة ذلك قبل البدء.",
      notifications:
        "عند تشغيل الإشعارات تعرف خدمة وسيطة عنوان حسابك وأجزاء المساحة التي عليها متابعتها وكيفية الوصول إلى جهازك عبر Google أو Apple. ينتهي ذلك عند إيقاف الإشعارات.",
      services:
        "عند ربط خدمة مثل GitHub أو Spotify يتصل جهازك بها وينطبق إشعار الخصوصية الخاص بها.",
      terms: "شروط مزوّد الخدمة",
      provider:
        "يدير مزوّد الخدمة أجهزة الحاسوب التي تُحفظ فيها مساحتك. توضح شروطه وإشعار الخصوصية كيف يعتني بها وكيف تنقل حسابك أو تحذفه.",
      back: "العودة إلى إنشاء الحساب",
    },
  } satisfies PageCatalogs<typeof english>,
};
