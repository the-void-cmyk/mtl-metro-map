import SchemaMarkup from "@/components/SchemaMarkup"
import { generateMapImageSchema } from "@/lib/seo"
import type { Locale } from "@/lib/i18n"
import assets from "@/lib/network-map-assets.json"

// The static network map drawn by scripts/network-map/generate.ts. File names,
// pixel sizes and the generation date come from the manifest that script
// writes, so regenerating the map keeps this figure in sync.

const BASE = "https://mtlmetromap.com"

function monthYear(locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${assets.generated}T12:00:00Z`))
}

function kb(bytes: number, locale: Locale): string {
  return `${Math.round(bytes / 1024)} ${locale === "fr" ? "Ko" : "KB"}`
}

const COPY = {
  en: {
    name: "Montreal Metro Map",
    alt: "Montreal metro map showing the STM Green, Orange, Yellow and Blue lines and the REM light rail, with every station, interchange and fare zone boundary",
    caption: (when: string) =>
      `The Montreal metro and REM network as of ${when}. The dashed REM branch to the airport is not open yet and is scheduled to open in 2027.`,
    openFull: "Open the map at full size",
    png: "Download PNG",
    pdf: "Download PDF",
    svg: "Download SVG",
    pdfDetail: "for 11 × 17 in paper",
    svgDetail: "vector",
    paragraphs: [
      "This map puts the four STM metro lines and the REM light rail on one diagram. The Green Line (1) runs from Angrignon to Honoré-Beaugrand and the Blue Line (5) links Snowdon and Saint-Michel. The Orange Line (2) starts at Côte-Vertu, crosses downtown and ends at Montmorency in Laval, while the Yellow Line (4) goes from Berri-UQAM to Longueuil. The REM runs from Brossard through Gare Centrale and McGill, then splits at Bois-Franc into branches for Deux-Montagnes and Anse-à-l’Orme.",
      "Stations with a thick black ring are interchanges. Berri-UQAM is the only station where three metro lines meet, and Lionel-Groulx, Snowdon and Jean-Talon each connect two lines. You can change between the metro and the REM at McGill and Édouard-Montpetit, and walk between Bonaventure and Gare Centrale. The dashed marks across the tracks are fare zone boundaries: the island of Montréal is zone A, and Laval, Longueuil and Brossard are in zone B.",
    ],
  },
  fr: {
    name: "Carte du métro de Montréal",
    alt: "Carte du métro de Montréal montrant les lignes verte, orange, jaune et bleue de la STM et le REM, avec toutes les stations, les correspondances et les limites des zones tarifaires",
    caption: (when: string) =>
      `Le réseau du métro et du REM de Montréal en ${when}. L’antenne du REM vers l’aéroport, en pointillé, n’est pas encore en service. Son ouverture est prévue en 2027.`,
    openFull: "Ouvrir la carte en plein format",
    png: "Télécharger le PNG",
    pdf: "Télécharger le PDF",
    svg: "Télécharger le SVG",
    pdfDetail: "format 11 × 17 po",
    svgDetail: "vectoriel",
    paragraphs: [
      "Cette carte réunit les quatre lignes du métro de la STM et le REM sur un seul plan. La ligne verte (1) relie Angrignon à Honoré-Beaugrand et la ligne bleue (5) relie Snowdon à Saint-Michel. La ligne orange (2) part de Côte-Vertu, traverse le centre-ville et se termine à Montmorency, à Laval, alors que la ligne jaune (4) va de Berri-UQAM à Longueuil. Le REM part de Brossard, passe par les stations Gare Centrale et McGill, puis se divise à Bois-Franc en deux antennes, l’une vers Deux-Montagnes et l’autre vers Anse-à-l’Orme.",
      "Les stations entourées d’un épais cercle noir sont des stations de correspondance. Berri-UQAM est la seule station où se croisent trois lignes de métro, alors que Lionel-Groulx, Snowdon et Jean-Talon en relient deux chacune. On passe du métro au REM aux stations McGill et Édouard-Montpetit, et on peut marcher entre Bonaventure et Gare Centrale. Les traits pointillés en travers des voies marquent les limites des zones tarifaires : l’île de Montréal forme la zone A, tandis que Laval, Longueuil et Brossard sont en zone B.",
    ],
  },
} as const

const buttonClass =
  "inline-flex items-center px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.15em] border-2 border-[var(--text-primary)] text-[var(--text-primary)] hover:bg-[var(--text-primary)] hover:text-[var(--surface)] transition-colors"

export default function NetworkMapFigure({ locale }: { locale: Locale }) {
  const a = assets[locale]
  const c = COPY[locale]
  const when = monthYear(locale)
  const caption = c.caption(when)
  const schema = generateMapImageSchema(
    {
      png: a.png,
      pngDisplay: a.pngDisplay,
      pdf: a.pdf,
      svg: a.svg,
      width: a.width,
      height: a.height,
      name: `${c.name} ${assets.generated.slice(0, 4)}`,
      caption,
      locale,
      date: assets.generated,
    },
    BASE,
  )

  return (
    <section className="mb-10">
      <SchemaMarkup data={schema} />
      <figure className="info-card">
        <a href={a.png} className="block bg-[#FCF8F2]">
          {/* A plain img keeps a stable, crawlable file URL for image search. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={a.png}
            srcSet={`${a.pngDisplay} ${a.displayWidth}w, ${a.png} ${a.width}w`}
            sizes="(min-width: 1152px) 1112px, calc(100vw - 40px)"
            width={a.width}
            height={a.height}
            alt={c.alt}
            fetchPriority="high"
            className="block w-full h-auto"
          />
          <span className="sr-only">{c.openFull}</span>
        </a>
        <figcaption className="border-t-2 border-[var(--text-primary)] px-5 py-4">
          <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">{caption}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
            <span className="inline-flex items-center gap-2">
              <a href={a.png} download className={buttonClass}>{c.png}</a>
              <span className="text-[12px] text-[var(--text-muted)]">
                {a.width}&nbsp;&times;&nbsp;{a.height}&nbsp;px, {kb(a.pngBytes, locale)}
              </span>
            </span>
            <span className="inline-flex items-center gap-2">
              <a href={a.pdf} download className={buttonClass}>{c.pdf}</a>
              <span className="text-[12px] text-[var(--text-muted)]">
                {c.pdfDetail}, {kb(a.pdfBytes, locale)}
              </span>
            </span>
            <span className="inline-flex items-center gap-2">
              <a href={a.svg} download className={buttonClass}>{c.svg}</a>
              <span className="text-[12px] text-[var(--text-muted)]">{c.svgDetail}</span>
            </span>
          </div>
        </figcaption>
      </figure>
      <div className="mt-6 max-w-3xl space-y-3 text-[15px] leading-relaxed text-[var(--text-secondary)]">
        {c.paragraphs.map((p) => (
          <p key={p.slice(0, 24)}>{p}</p>
        ))}
      </div>
    </section>
  )
}
