const themeToggle = document.getElementById("theme-toggle");
const emailCopy = document.getElementById("email-copy");
const emailLink = document.getElementById("email-link");
const linkPreview = document.getElementById("link-preview");
const linkedinLink = document.getElementById("linkedin-link");
const githubLink = document.getElementById("github-link");
const projectsLink = document.getElementById("projects-link");
const homeLink = document.getElementById("home-link");

const links = {
  "link-1": "https://aresty.rutgers.edu/",
  "link-2": "https://www.nyc.gov/content/omb/pages/",
  "link-3": "https://github.com/mihirchanduka/toni",
  "link-4": "https://github.com/mihirchanduka/posterboxd",
  "link-5": "https://github.com/mihirchanduka/Optical-Flow-Anticheat",
  "link-6": "https://devpost.com/software/brahma",
  "link-7": "https://github.com/mihirchanduka/RUHealthHacks",
  "link-8": "https://devpost.com/software/seis-to-seven",
  "link-9": "https://devpost.com/software/signsense-hyeclg",
  "link-10": "https://github.com/mihirchanduka/EKGuide",
  "link-11": "https://pracsys.cs.rutgers.edu/",
  "link-12": "https://www.ibm.com/us-en",
  "link-13": "https://github.com/mihirchanduka/alvium_recorder",
  "link-14": "https://devpost.com/software/domi-wtchxe",
};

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
    let currentTheme = document.documentElement.getAttribute("data-theme");
    let targetTheme = "1";
    switch (currentTheme) {
      case "1":
        targetTheme = "2";
        break;
      case "2":
        targetTheme = "3";
        break;
      case "3":
        targetTheme = "4";
        break;
      case "4":
        targetTheme = "5";
        break;
      case "5":
        targetTheme = "6";
        break;
      case "6":
        targetTheme = "7";
        break;
    }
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
    navigator.clipboard.writeText("chandukamihir@proton.com");
    const root = document.querySelector(":root");
    root.style.setProperty("--copy-text", `" [COPIED]"`);
  };
}

if (emailLink) {
  emailLink.onclick = () => {
    window.location.href = "mailto:chandukamihir@proton.com";
  };
}

if (linkedinLink) {
  linkedinLink.onclick = () => {
    window.open("https://www.linkedin.com/in/mihirchanduka/", "_blank");
  };
}

if (githubLink) {
  githubLink.onclick = () => {
    window.open("https://github.com/mihirchanduka", "_blank");
  };
}

if (projectsLink) {
  projectsLink.onclick = () => {
    window.location.href = "projects/";
  };
}

if (homeLink) {
  homeLink.onclick = () => {
    window.location.href = "../";
  };
}

for (const [id, url] of Object.entries(links)) {
  const linkElement = document.getElementById(id);
  if (linkElement) {
    linkElement.onclick = () => {
      window.open(url, "_blank");
    };
  }
}
