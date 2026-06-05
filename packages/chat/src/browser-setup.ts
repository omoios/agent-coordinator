// Setup for the real-browser ("browser") vitest project. Loads the app's full
// Tailwind v4 stylesheet so components render with their real theme tokens
// (the brown-red "Vertical sheen" palette), and applies the `.dark` class the
// app ships by default (next-themes defaultTheme="dark") so visual baselines
// match what users actually see.
import "./styles.css";

document.documentElement.classList.add("dark");
