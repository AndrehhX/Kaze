import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import jsxA11y from "eslint-plugin-jsx-a11y";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Accesibilidad: reglas recomendadas de jsx-a11y en todos los componentes
  // (el plugin ya lo registra eslint-config-next; aquí solo se amplían las reglas).
  {
    files: ["**/*.{jsx,tsx}"],
    rules: { ...jsxA11y.flatConfigs.recommended.rules },
  },
  // Excepciones justificadas: el camino de teclado existe en otro elemento
  // (carrusel con flechas, lector de manga, reproductor con atajos de teclado).
  {
    files: ["src/components/home/hero-carousel.tsx", "src/components/manga/reader/reader.tsx", "src/components/player/player.tsx"],
    rules: {
      "jsx-a11y/no-noninteractive-element-interactions": "off",
      "jsx-a11y/click-events-have-key-events": "off",
      "jsx-a11y/no-static-element-interactions": "off",
      "jsx-a11y/no-noninteractive-tabindex": "off",
    },
  },
  {
    // Spoiler con role="button" condicional en un <p>.
    files: ["src/components/social/anime-comments.tsx"],
    rules: { "jsx-a11y/no-noninteractive-element-interactions": "off" },
  },
  // Campos de búsqueda y diálogos con foco inicial: autoFocus es lo correcto ahí
  // (el patrón combobox usa aria-activedescendant, las opciones no se enfocan).
  {
    files: ["src/components/shell/command-palette.tsx", "src/components/social/comments.tsx", "src/components/library/collections.tsx"],
    rules: { "jsx-a11y/no-autofocus": "off", "jsx-a11y/interactive-supports-focus": "off", "jsx-a11y/click-events-have-key-events": "off" },
  },
  // El reproductor recibe subtítulos desde manifiestos HLS, no como <track> estático.
  {
    files: ["src/components/player/player.tsx"],
    rules: { "jsx-a11y/media-has-caption": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
