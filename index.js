const themeToggle = document.getElementById("theme-toggle");
const emailCopy = document.getElementById("email-copy");
const projectDescription = document.getElementById("project-description-text");

const storedTheme =
  localStorage.getItem("theme") ||
  (window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light");

if (storedTheme) {
  document.documentElement.setAttribute(
    "data-theme",
    storedTheme === "dark" ? "6" : storedTheme === "light" ? "2" : storedTheme,
  );
}

if (themeToggle) {
  themeToggle.onclick = () => {
    const currentTheme = Number(
      document.documentElement.getAttribute("data-theme"),
    );
    const targetTheme = String((currentTheme % 7) + 1);
    document.documentElement.setAttribute("data-theme", targetTheme);
    localStorage.setItem("theme", targetTheme);
  };
}

if (emailCopy) {
  emailCopy.onmouseenter = () => {
    const root = document.querySelector(":root");
    root.style.setProperty("--copy-text", `" [+]"`);
  };

  emailCopy.onfocus = () => {
    const root = document.querySelector(":root");
    root.style.setProperty("--copy-text", `" [+]"`);
  };

  emailCopy.onclick = () => {
    navigator.clipboard?.writeText("chandukamihir@proton.com");
    const root = document.querySelector(":root");
    root.style.setProperty("--copy-text", `" [COPIED]"`);
  };
}

if (projectDescription) {
  const defaultDescription = projectDescription.textContent;
  let hoveredProject = null;
  let focusedProject = null;

  const updateDescription = () => {
    const activeProject = hoveredProject || focusedProject;
    projectDescription.textContent =
      activeProject?.dataset.description || defaultDescription;
  };

  for (const link of document.querySelectorAll(".project-link")) {
    link.addEventListener("mouseenter", () => {
      hoveredProject = link;
      updateDescription();
    });
    link.addEventListener("mouseleave", () => {
      hoveredProject = null;
      updateDescription();
    });
    link.addEventListener("focus", () => {
      focusedProject = link;
      updateDescription();
    });
    link.addEventListener("blur", () => {
      focusedProject = null;
      updateDescription();
    });
  }
}
