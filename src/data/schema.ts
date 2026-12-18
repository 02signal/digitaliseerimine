// Shared structured-data nodes. One organisation id is used by all sister sites.
export const ORG_ID = "https://www.ettevotluskeskus.ee/#organization";
export const WEBSITE_ID = "https://digitaliseerimine.ee/#website";

export const organizationNode = {
  "@type": "Organization",
  "@id": ORG_ID,
  name: "Ettevõtluskeskus",
  legalName: "Ettevõtluskeskus OÜ",
  url: "https://www.ettevotluskeskus.ee/",
  sameAs: [
    "https://www.ettevotluskeskus.ee/",
    "https://ariregister.rik.ee/est/company/14127891"
  ]
};

// The site contact belongs to the service, not to the shared organisation node:
// the shared node must be identical on every site.
export const siteContactChannel = {
  "@type": "ServiceChannel",
  servicePhone: {
    "@type": "ContactPoint",
    contactType: "customer support",
    telephone: "+37258180435",
    email: "info@02signal.ai",
    areaServed: "EE",
    availableLanguage: ["et"]
  }
};
