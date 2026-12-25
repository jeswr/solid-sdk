// AUTHORED-BY Claude Opus 5.6
import { useLocale } from "@jeswr/suite-i18n/react";

interface ShellNames {
  toggleSidebar: string;
  toggleDetails: string;
  close: (title: string) => string;
}

const english: ShellNames = {
  toggleSidebar: "Toggle sidebar",
  toggleDetails: "Toggle details pane",
  close: (title) => `Close ${title.toLowerCase()}`,
};
/** Names of the frame's own buttons, which the shared catalogues don't hold. */
const names: Record<string, ShellNames> = {
  ar: {
    toggleSidebar: "إظهار الشريط الجانبي أو إخفاؤه",
    toggleDetails: "إظهار لوحة التفاصيل أو إخفاؤها",
    close: (title) => `إغلاق ${title}`,
  },
  de: {
    toggleSidebar: "Seitenleiste ein- oder ausblenden",
    toggleDetails: "Detailbereich ein- oder ausblenden",
    close: (title) => `${title} schließen`,
  },
  es: {
    toggleSidebar: "Mostrar u ocultar la barra lateral",
    toggleDetails: "Mostrar u ocultar el panel de detalles",
    close: (title) => `Cerrar ${title}`,
  },
  fr: {
    toggleSidebar: "Afficher ou masquer la barre latérale",
    toggleDetails: "Afficher ou masquer le volet des détails",
    close: (title) => `Fermer ${title}`,
  },
  pt: {
    toggleSidebar: "Mostrar ou ocultar a barra lateral",
    toggleDetails: "Mostrar ou ocultar o painel de detalhes",
    close: (title) => `Fechar ${title}`,
  },
};

export function useShellNames(): ShellNames {
  return names[useLocale()] ?? english;
}
