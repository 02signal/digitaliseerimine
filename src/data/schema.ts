// Shared structured-data nodes. One organisation id is used by all sister sites.
export const ORG_ID = "https://www.ettevotluskeskus.ee/#organization";
export const WEBSITE_ID = "https://digitaliseerimine.ee/#website";

export const organizationNode = {
  "@type": "Organization",
  "@id": ORG_ID,
  name: "Ettevõtluskeskus",
  legalName: "Ettevõtluskeskus OÜ",
  url: "https://www.ettevotluskeskus.ee/",
  email: "info@02signal.ai",
  telephone: "+37258180435",
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer support",
    telephone: "+37258180435",
    email: "info@02signal.ai",
    areaServed: "EE",
    availableLanguage: ["et"]
  },
  sameAs: ["https://www.ettevotluskeskus.ee/"]
};
