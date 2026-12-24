import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountSettings } from "@/components/settings/panels";
import { MyReports } from "@/components/social/my-reports";
import { RequestAnime } from "@/components/anime/request-anime";
import { SubtitleUploadDialog } from "@/components/anime/subtitle-upload-dialog";

export const metadata: Metadata = { title: "Cuenta · Configuración" };

export default function Page() {
  return (
    <>
      <Suspense fallback={<div className="k-skeleton h-64" />}>
        <AccountSettings />
      </Suspense>
      <MyReports />
      <RequestAnime />
      <SubtitleUploadDialog />
    </>
  );
}
