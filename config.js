/* Instellingen voor deze klant-app.
   Zelfde code voor elke klant; enkel dit bestand, manifest.webmanifest en de map icons verschillen.
   LET OP: "opslag" nooit wijzigen na ingebruikname, anders start de app leeg. */
self.APP = {
  naam: 'Algemene elektriciteitswerken Kenneth Timmerman', // in de app en in back-ups
  kort: 'KT Elektriciteit',            // in de titelbalk van de browser
  slug: 'tijdregistratie',             // begin van bestandsnamen (back-up, export)
  opslag: 'tijdregistratie',           // naam van de opslag op het toestel (NIET wijzigen)
  cache: 'tijdregistratie-v',          // naam van de offline-cache
  accent2: '#f2f2f2',                  // lichte achtergrondkleur voor accenten
  demoWerk: ['Extra stopcontacten keuken', 'Herstelling na waterschade', 'Bijkomende verlichting buiten', 'Spoedinterventie'],
};
