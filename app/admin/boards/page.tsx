import { getServerSession } from "next-auth";
import { getTranslations } from "next-intl/server";
import { authOptions } from "@/lib/auth";
import { roleService } from "@/lib/services/role";
import { boardService } from "@/lib/services/board";
import { toISOString } from "@/lib/cache";
import { BoardsContent } from "./boards-content";

export default async function AdminBoardsPage() {
  const session = (await getServerSession(authOptions))!;
  const userId = session.user.id;

  const isAdmin = await roleService.isAdmin(userId);

  const boards = await boardService.findAllWithThreadCount(userId);

  const t = await getTranslations("adminBoards");
  const tCommon = await getTranslations("common");
  const tSidebar = await getTranslations("adminSidebar");

  return (
    <BoardsContent
      boards={boards.map((board) => ({
        id: board.id,
        name: board.name,
        defaultUsername: board.defaultUsername,
        deleted: board.deleted,
        threadCount: board.threadCount,
        threadsPerPage: board.threadsPerPage,
        responsesPerPage: board.responsesPerPage,
        maxResponsesPerThread: board.maxResponsesPerThread,
        blockForeignIp: board.blockForeignIp,
        blockIpRanges: board.blockIpRanges,
        verifiedOnly: board.verifiedOnly,
        writeLocked: board.writeLocked,
        showUserCount: board.showUserCount,
        uploadMaxSize: board.uploadMaxSize,
        uploadMimeTypes: board.uploadMimeTypes,
        createdAt: toISOString(board.createdAt),
      }))}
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
      canCreate={isAdmin}
      canUpdate={isAdmin}
      labels={{
        title: t("title"),
        createBoard: t("createBoard"),
        id: t("id"),
        idPlaceholder: t("idPlaceholder"),
        name: t("name"),
        namePlaceholder: t("namePlaceholder"),
        defaultUsername: t("defaultUsername"),
        defaultUsernamePlaceholder: t("defaultUsernamePlaceholder"),
        threads: t("threads"),
        manageThreads: t("manageThreads"),
        manageNotices: t("manageNotices"),
        manageResponses: t("manageResponses"),
        status: t("status"),
        actions: t("actions"),
        active: t("active"),
        deleted: t("deleted"),
        edit: t("edit"),
        delete: t("delete"),
        restore: t("restore"),
        notices: t("notices"),
        noBoards: t("noBoards"),
        confirmDelete: t("confirmDelete"),
        confirmRestore: t("confirmRestore"),
        settings: t("settings"),
        threadsPerPage: t("threadsPerPage"),
        responsesPerPage: t("responsesPerPage"),
        maxResponsesPerThread: t("maxResponsesPerThread"),
        blockForeignIp: t("blockForeignIp"),
        blockIpRanges: t("blockIpRanges"),
        verifiedOnly: t("verifiedOnly"),
        writeLocked: t("writeLocked"),
        showUserCount: t("showUserCount"),
        uploadMaxSize: t("uploadMaxSize"),
        uploadMaxSizePlaceholder: t("uploadMaxSizePlaceholder"),
        uploadMimeTypes: t("uploadMimeTypes"),
        uploadMimeTypesPlaceholder: t("uploadMimeTypesPlaceholder"),
        save: t("save"),
        cancel: t("cancel"),
        create: t("create"),
        createTitle: t("createTitle"),
        editTitle: t("editTitle"),
        yes: t("yes"),
        no: t("no"),
        required: t("required"),
        fixThreadCount: t("fixThreadCount"),
      }}
    />
  );
}
