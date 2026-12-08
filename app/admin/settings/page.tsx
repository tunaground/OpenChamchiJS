import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { getTranslations } from "next-intl/server";
import { authOptions } from "@/lib/auth";
import { roleService } from "@/lib/services/role";
import { globalSettingsService } from "@/lib/services/global-settings";
import { isGeoIpAvailable } from "@/lib/ip";
import { AdminSettingsContent } from "./admin-settings-content";

export default async function AdminSettingsPage() {
  const session = (await getServerSession(authOptions))!;
  const userId = session.user.id;

  const isAdmin = await roleService.isAdmin(userId);
  if (!isAdmin) {
    redirect("/admin/boards");
  }

  const settings = await globalSettingsService.get();
  const geoIpAvailable = isGeoIpAvailable();

  const t = await getTranslations("adminSettings");
  const tCommon = await getTranslations("common");
  const tSidebar = await getTranslations("adminSidebar");

  return (
    <AdminSettingsContent
      initialSettings={{
        siteTitle: settings.siteTitle,
        siteDescription: settings.siteDescription,
        countryCode: settings.countryCode,
        blockedIpRanges: settings.blockedIpRanges,
        homepageContent: settings.homepageContent,
        customLinks: settings.customLinks,
        indexCustomHtml: settings.indexCustomHtml,
        threadCustomHtml: settings.threadCustomHtml,
        robotsTxt: settings.robotsTxt,
        tripcodeSalt: settings.tripcodeSalt,
        gaTrackingId: settings.gaTrackingId,
        realtimeProvider: settings.realtimeProvider,
        realtimeApiKey: settings.realtimeApiKey,
        realtimeWsUrl: settings.realtimeWsUrl,
        realtimeWsApiUrl: settings.realtimeWsApiUrl,
        realtimeWsApiKey: settings.realtimeWsApiKey,
        realtimeWsTokenSecret: settings.realtimeWsTokenSecret,
        storageProvider: settings.storageProvider,
        storageUrl: settings.storageUrl,
        storageSecret: settings.storageSecret,
        storageBucket: settings.storageBucket,
        s3Region: settings.s3Region,
        s3Endpoint: settings.s3Endpoint,
        s3AccessKeyId: settings.s3AccessKeyId,
        s3SecretAccessKey: settings.s3SecretAccessKey,
        s3Bucket: settings.s3Bucket,
        s3PublicUrl: settings.s3PublicUrl,
        archiveBaseUrl: settings.archiveBaseUrl,
        archiveBoards: settings.archiveBoards,
        archiveRedirect: settings.archiveRedirect,
        pushWatchLimit: settings.pushWatchLimit,
        pushCooldownSeconds: settings.pushCooldownSeconds,
        vapidPublicKey: settings.vapidPublicKey,
        vapidSubject: settings.vapidSubject,
      }}
      geoIpAvailable={geoIpAvailable}
      authLabels={{ login: tCommon("login"), logout: tCommon("logout") }}
      sidebarLabels={{
        admin: tSidebar("admin"),
        backToHome: tSidebar("backToHome"),
        boards: tSidebar("boards"),
        users: tSidebar("users"),
        settings: tSidebar("settings"),
        globalNotices: tSidebar("globalNotices"),
      }}
      isAdmin={isAdmin}
      canUpdate={isAdmin}
      labels={{
        title: t("title"),
        siteTitle: t("siteTitle"),
        siteTitlePlaceholder: t("siteTitlePlaceholder"),
        siteTitleDescription: t("siteTitleDescription"),
        siteDescription: t("siteDescription"),
        siteDescriptionPlaceholder: t("siteDescriptionPlaceholder"),
        siteDescriptionDescription: t("siteDescriptionDescription"),
        countryCode: t("countryCode"),
        countryCodePlaceholder: t("countryCodePlaceholder"),
        countryCodeDescription: t("countryCodeDescription"),
        blockedIpRanges: t("blockedIpRanges"),
        blockedIpRangesDescription: t("blockedIpRangesDescription"),
        blockedIpRangesInvalid: t.raw("blockedIpRangesInvalid"),
        homepageContent: t("homepageContent"),
        homepageContentPlaceholder: t("homepageContentPlaceholder"),
        homepageContentDescription: t("homepageContentDescription"),
        tripcodeSalt: t("tripcodeSalt"),
        tripcodeSaltPlaceholder: t("tripcodeSaltPlaceholder"),
        tripcodeSaltDescription: t("tripcodeSaltDescription"),
        save: t("save"),
        saved: t("saved"),
        geoIpStatus: t("geoIpStatus"),
        geoIpAvailable: t("geoIpAvailable"),
        geoIpUnavailable: t("geoIpUnavailable"),
        geoIpUnavailableDescription: t("geoIpUnavailableDescription"),
        customLinks: t("customLinks"),
        customLinksDescription: t("customLinksDescription"),
        addLink: t("addLink"),
        linkLabel: t("linkLabel"),
        linkLabelPlaceholder: t("linkLabelPlaceholder"),
        linkUrl: t("linkUrl"),
        linkUrlPlaceholder: t("linkUrlPlaceholder"),
        noLinks: t("noLinks"),
        deleteLink: t("deleteLink"),
        indexCustomHtml: t("indexCustomHtml"),
        indexCustomHtmlPlaceholder: t("indexCustomHtmlPlaceholder"),
        indexCustomHtmlDescription: t("indexCustomHtmlDescription"),
        threadCustomHtml: t("threadCustomHtml"),
        threadCustomHtmlPlaceholder: t("threadCustomHtmlPlaceholder"),
        threadCustomHtmlDescription: t("threadCustomHtmlDescription"),
        robotsTxt: t("robotsTxt"),
        robotsTxtPlaceholder: t("robotsTxtPlaceholder"),
        robotsTxtDescription: t("robotsTxtDescription"),
        gaTrackingId: t("gaTrackingId"),
        gaTrackingIdPlaceholder: t("gaTrackingIdPlaceholder"),
        gaTrackingIdDescription: t("gaTrackingIdDescription"),
        cacheManagement: t("cacheManagement"),
        cacheManagementDescription: t("cacheManagementDescription"),
        invalidateAll: t("invalidateAll"),
        invalidating: t("invalidating"),
        invalidated: t("invalidated"),
      }}
    />
  );
}
