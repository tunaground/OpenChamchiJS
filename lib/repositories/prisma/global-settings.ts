import { prisma } from "@/lib/prisma";
import type { GlobalSettings } from "@prisma/client";
import {
  GlobalSettingsRepository,
  GlobalSettingsData,
  UpdateGlobalSettingsInput,
  CustomLink,
  ArchiveBoard,
} from "@/lib/repositories/interfaces/global-settings";

const DEFAULT_ID = "default";

function parseJsonArray<T>(json: string | null): T[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

function toGlobalSettingsData(settings: GlobalSettings): GlobalSettingsData {
  return {
    ...settings,
    customLinks: parseJsonArray<CustomLink>(settings.customLinks),
    archiveBoards: parseJsonArray<ArchiveBoard>(settings.archiveBoards),
  };
}

export const globalSettingsRepository: GlobalSettingsRepository = {
  async get(): Promise<GlobalSettingsData> {
    const settings = await prisma.globalSettings.findUnique({
      where: { id: DEFAULT_ID },
    });

    if (!settings) {
      // Create default settings if not exists
      const created = await prisma.globalSettings.create({
        data: {
          id: DEFAULT_ID,
          siteTitle: "OpenChamchiJS",
          siteDescription: "OpenChamchiJS - Open Source Forum",
          countryCode: "KR",
          homepageContent: null,
          customLinks: null,
        },
      });
      return toGlobalSettingsData(created);
    }

    return toGlobalSettingsData(settings);
  },

  async update(data: UpdateGlobalSettingsInput): Promise<GlobalSettingsData> {
    const updateData: {
      siteTitle?: string;
      siteDescription?: string;
      countryCode?: string;
      blockedIpRanges?: string;
      homepageContent?: string | null;
      customLinks?: string | null;
      indexCustomHtml?: string | null;
      threadCustomHtml?: string | null;
      robotsTxt?: string | null;
      tripcodeSalt?: string | null;
      gaTrackingId?: string | null;
      realtimeProvider?: string | null;
      realtimeApiKey?: string | null;
      realtimeWsUrl?: string | null;
      realtimeWsApiUrl?: string | null;
      realtimeWsApiKey?: string | null;
      realtimeWsTokenSecret?: string | null;
      storageProvider?: string | null;
      storageUrl?: string | null;
      storageSecret?: string | null;
      storageBucket?: string | null;
      s3Region?: string | null;
      s3Endpoint?: string | null;
      s3AccessKeyId?: string | null;
      s3SecretAccessKey?: string | null;
      s3Bucket?: string | null;
      s3PublicUrl?: string | null;
      archiveBaseUrl?: string | null;
      archiveBoards?: string | null;
      archiveRedirect?: boolean;
      pushWatchLimit?: number;
      pushCooldownSeconds?: number;
      vapidPublicKey?: string | null;
      vapidPrivateKey?: string | null;
      vapidSubject?: string | null;
    } = {};

    if (data.siteTitle !== undefined) {
      updateData.siteTitle = data.siteTitle;
    }
    if (data.siteDescription !== undefined) {
      updateData.siteDescription = data.siteDescription ?? "";
    }
    if (data.countryCode !== undefined) {
      updateData.countryCode = data.countryCode;
    }
    if (data.blockedIpRanges !== undefined) {
      updateData.blockedIpRanges = data.blockedIpRanges;
    }
    if (data.homepageContent !== undefined) {
      updateData.homepageContent = data.homepageContent;
    }
    if (data.customLinks !== undefined) {
      updateData.customLinks = JSON.stringify(data.customLinks);
    }
    if (data.indexCustomHtml !== undefined) {
      updateData.indexCustomHtml = data.indexCustomHtml;
    }
    if (data.threadCustomHtml !== undefined) {
      updateData.threadCustomHtml = data.threadCustomHtml;
    }
    if (data.robotsTxt !== undefined) {
      updateData.robotsTxt = data.robotsTxt;
    }
    if (data.tripcodeSalt !== undefined) {
      updateData.tripcodeSalt = data.tripcodeSalt;
    }
    if (data.gaTrackingId !== undefined) {
      updateData.gaTrackingId = data.gaTrackingId;
    }
    if (data.realtimeProvider !== undefined) {
      updateData.realtimeProvider = data.realtimeProvider;
    }
    if (data.realtimeApiKey !== undefined) {
      updateData.realtimeApiKey = data.realtimeApiKey;
    }
    if (data.realtimeWsUrl !== undefined) {
      updateData.realtimeWsUrl = data.realtimeWsUrl;
    }
    if (data.realtimeWsApiUrl !== undefined) {
      updateData.realtimeWsApiUrl = data.realtimeWsApiUrl;
    }
    if (data.realtimeWsApiKey !== undefined) {
      updateData.realtimeWsApiKey = data.realtimeWsApiKey;
    }
    if (data.realtimeWsTokenSecret !== undefined) {
      updateData.realtimeWsTokenSecret = data.realtimeWsTokenSecret;
    }
    if (data.storageProvider !== undefined) {
      updateData.storageProvider = data.storageProvider;
    }
    if (data.storageUrl !== undefined) {
      updateData.storageUrl = data.storageUrl;
    }
    if (data.storageSecret !== undefined) {
      updateData.storageSecret = data.storageSecret;
    }
    if (data.storageBucket !== undefined) {
      updateData.storageBucket = data.storageBucket;
    }
    if (data.s3Region !== undefined) {
      updateData.s3Region = data.s3Region;
    }
    if (data.s3Endpoint !== undefined) {
      updateData.s3Endpoint = data.s3Endpoint;
    }
    if (data.s3AccessKeyId !== undefined) {
      updateData.s3AccessKeyId = data.s3AccessKeyId;
    }
    if (data.s3SecretAccessKey !== undefined) {
      updateData.s3SecretAccessKey = data.s3SecretAccessKey;
    }
    if (data.s3Bucket !== undefined) {
      updateData.s3Bucket = data.s3Bucket;
    }
    if (data.s3PublicUrl !== undefined) {
      updateData.s3PublicUrl = data.s3PublicUrl;
    }
    if (data.archiveBaseUrl !== undefined) {
      updateData.archiveBaseUrl = data.archiveBaseUrl;
    }
    if (data.archiveBoards !== undefined) {
      updateData.archiveBoards = data.archiveBoards ? JSON.stringify(data.archiveBoards) : null;
    }
    if (data.archiveRedirect !== undefined) {
      updateData.archiveRedirect = data.archiveRedirect;
    }
    if (data.pushWatchLimit !== undefined) {
      updateData.pushWatchLimit = data.pushWatchLimit;
    }
    if (data.pushCooldownSeconds !== undefined) {
      updateData.pushCooldownSeconds = data.pushCooldownSeconds;
    }
    if (data.vapidPublicKey !== undefined) {
      updateData.vapidPublicKey = data.vapidPublicKey;
    }
    if (data.vapidPrivateKey !== undefined) {
      updateData.vapidPrivateKey = data.vapidPrivateKey;
    }
    if (data.vapidSubject !== undefined) {
      updateData.vapidSubject = data.vapidSubject;
    }

    const updated = await prisma.globalSettings.upsert({
      where: { id: DEFAULT_ID },
      update: updateData,
      create: { id: DEFAULT_ID, ...updateData },
    });

    return toGlobalSettingsData(updated);
  },
};
