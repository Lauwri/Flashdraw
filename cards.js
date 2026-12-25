// A physical deck keeps answers off a shared screen during TV play.
(() => {
  let sheet, styles;

  function clearCards() {
    window.removeEventListener('afterprint', clearCards);
    sheet?.remove();
    styles?.remove();
    sheet = styles = null;
  }

  globalThis.clearCards = clearCards;
  globalThis.printCards = function printCards(language) {
    clearCards();
    const lang = language === 'fi' ? 'fi' : 'en';
    const words = [...globalThis.FLASH_WORDS[lang]];
    sheet = document.createElement('section');
    sheet.id = 'printCards';
    sheet.lang = lang;
    sheet.style.display = 'none';
    for (let i = 0; i < 36; i++) {
      const index = Math.floor(Math.random() * words.length);
      const card = document.createElement('div');
      card.textContent = words.splice(index, 1)[0];
      if (card.textContent.length > 10) card.style.fontSize = '12pt';
      sheet.append(card);
    }

    styles = document.createElement('style');
    styles.media = 'print';
    styles.textContent = `
      @page { size: A4 portrait; margin: 12mm; }
      html, body {
        display: block !important; color-scheme: light; background: white !important;
        margin: 0 !important; padding: 0 !important; min-height: 0 !important; height: auto !important;
      }
      body > :not(#printCards), dialog::backdrop { display: none !important; }
      #printCards {
        display: grid !important; grid-template-columns: repeat(4, minmax(0, 1fr));
        grid-auto-rows: 29mm; border: 0.3mm dashed #888; border-width: 0.3mm 0 0 0.3mm;
        color: #14142a; font: 700 15pt/1.1 DM, Arial, sans-serif;
      }
      #printCards > div {
        display: grid; align-content: center; gap: 2mm; padding: 1mm;
        text-align: center; overflow-wrap: anywhere; break-inside: avoid;
        border: 0.3mm dashed #888; border-width: 0 0.3mm 0.3mm 0;
      }
      #printCards > div::before {
        content: 'Flashdraw'; font: italic 800 8pt/1 Title, Arial, sans-serif; color: #525274;
      }
    `;
    document.head.append(styles);
    document.body.append(sheet);
    window.addEventListener('afterprint', clearCards, { once: true });
    try {
      window.print();
    } catch (error) {
      clearCards();
      throw error;
    }
  };
})();
