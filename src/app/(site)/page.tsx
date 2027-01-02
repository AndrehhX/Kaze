import { Suspense } from "react";
import type { Metadata } from "next";
import { WrappedHint } from "@/components/wrapped/wrapped-hint";
import { getClassics, getHomeData } from "@/lib/anilist/service";
import { getAniZipLogos } from "@/lib/anizip";
import { HeroCarousel, HeroSkeleton } from "@/components/home/hero-carousel";
import {
  CalendarHint,
  CommunityFavorites,
  HiddenGemsSection,
  OpenCinemaBanner,
  RailSection,
  RecentlyReleased,
  SeasonBento,
  StatCredit,
  TopRatedEditorial,
  UpcomingSection,
} from "@/components/home/sections";
import { BecauseYouLoved, ContinueWatching, FavoriteGenres, FriendsAreWatching, LibraryNudge, RecommendedForYou } from "@/components/home/personal";
import { RailSkeleton } from "@/components/anime/skeletons";
import { AdsterraBanner } from "@/components/ads/adsterra-banner";
import { SEASONS } from "@/lib/anilist/browse-params";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function HomePage() {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <HomeContent />
    </Suspense>
  );
}

async function HomeContent() {
  // Cargar portada y vitrina de clásicos en paralelo; si AniList falla, mostrar portada reducida.
  const [d, classics] = await Promise.all([
    getHomeData().catch((err: Error) => {
      console.error("[home] AniList no respondió:", err?.message);
      return null;
    }),
    getClassics().catch(() => []),
  ]);
  if (!d) {
    return (
      <>
        <HeroSkeleton />
        <ContinueWatching />
        <LibraryNudge />
        <CalendarHint />
      </>
    );
  }
  const seen = new Set<number>();
  const hero = [...d.trending, ...d.season].filter((m) => m.bannerImage && !seen.has(m.id) && seen.add(m.id)).slice(0, 6);
  const heroLogos = await getAniZipLogos(hero.map((m) => m.id)).catch(() => ({}));
  const seasonLabel = `${SEASONS.find((s) => s.value === d.seasonInfo.season)?.label} ${d.seasonInfo.year}`;
  const pool = [...d.trending, ...d.season, ...d.top, ...d.gems, ...d.favourites];
  const firstBanner = hero[0]?.bannerImage;

  return (
    <>
      {firstBanner && (
        <link
          rel="preload"
          as="image"
          href={firstBanner}
          fetchPriority="high"
        />
      )}
      <HeroCarousel items={hero} kickerPrefix={seasonLabel} trendingIds={d.trending.map((t) => t.id)} logos={heroLogos} />
      <WrappedHint />
      <ContinueWatching />
      <LibraryNudge />
      <RailSection id="trending-h" title="Tendencias del momento" jp="急上昇" kicker="Ahora mismo en AniList" media={d.trending} ranked href="/discover?sort=TRENDING_DESC" />
      <SeasonBento media={d.season} season={d.seasonInfo.season} year={d.seasonInfo.year} />
      <AdsterraBanner />
      <RecommendedForYou pool={pool} />
      <RecentlyReleased items={d.recent} />
      <TopRatedEditorial media={d.top} />
      <HiddenGemsSection media={d.gems} />
      {classics.length > 0 && (
        <RailSection id="classics" title="Clásicos que no envejecen" jp="名作" kicker="Antes de 2006" media={classics} href="/discover?yearTo=2005" />
      )}

      <UpcomingSection media={d.upcoming} />
      <FavoriteGenres />
      <FriendsAreWatching />
      <BecauseYouLoved />
      <CommunityFavorites media={d.favourites} />
      <CalendarHint />

      <StatCredit />
    </>
  );
}

function HomeSkeleton() {
  return (
    <>
      <HeroSkeleton />
      <RailSkeleton />
      <RailSkeleton />
    </>
  );
}
