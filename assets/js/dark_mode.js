// Light / dark switch. Listens on the whole page so it keeps working if the menu is re-drawn by the editor.
document.addEventListener("click",function(e){var t=e.target.closest&&e.target.closest("#light-toggle");if(t){e.preventDefault();toggleTheme(localStorage.getItem("theme"))}});
