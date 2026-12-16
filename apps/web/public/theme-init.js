;(function () {
  try {
    // A night desk reads best at night: dark unless the visitor chose light.
    if (localStorage.getItem('nightjar-theme') !== 'light') {
      document.documentElement.classList.add('dark')
    }
  } catch {}
})()
