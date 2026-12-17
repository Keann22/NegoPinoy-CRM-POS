'use client';

import React, { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { RefreshCw, MessageSquare, MessageCircle, MessageSquareText } from 'lucide-react';
import { useChat } from '@/hooks/useChat';
import { useChatCustomerDossier } from '@/hooks/useChatCustomerDossier';
import { useChatDraft } from '@/hooks/useChatDraft';
import { useChatPancakeContext } from '@/hooks/useChatPancakeContext';
import { useChatComments } from '@/hooks/useChatComments';
import { ChatSidebar } from '@/components/dashboard/chat/ChatSidebar';
import { ChatMessageThread } from '@/components/dashboard/chat/ChatMessageThread';
import { ChatComposer } from '@/components/dashboard/chat/ChatComposer';
import { ChatbotDraftBanner } from '@/components/dashboard/chat/ChatbotDraftBanner';
import { CustomerProfilePanel } from '@/components/dashboard/chat/CustomerProfilePanel';
import { ChatCommentsList } from '@/components/dashboard/chat/ChatCommentsList';
import { ChatCommentWorkspace } from '@/components/dashboard/chat/ChatCommentWorkspace';
import { SendProductLinkDialog } from '@/components/dashboard/chat/SendProductLinkDialog';
import { AddOrderDialog } from '@/components/dashboard/order-dialog';

function ChatHistoryContent() {
  const searchParams = useSearchParams();
  const initialPsid = searchParams.get('psid');
  const [injectedDraft, setInjectedDraft] = useState<{ id: number; text: string } | null>(null);
  const [chatMode, setChatMode] = useState<'inbox' | 'comments'>('inbox');
  const [productLinkOpen, setProductLinkOpen] = useState(false);

  const {
    threads,
    activeThread,
    activeMessages,
    selectedPsid,
    selectConversation,
    searchQuery,
    setSearchQuery,
    filterTab,
    setFilterTab,
    loadingChats,
    refreshChats,
    isRealtimeActive,
    customerDetail,
    customerOrders,
    matchedCandidates,
    loadingCustomer,
    linkingAccount,
    savingNotes,
    saveCustomerNotes,
    updateCustomer,
    linkToCustomerAccount,
    unlinkAccount,
    dismissCandidate,
    reloadDossier,
    sendReply,
  } = useChat(initialPsid);

  const {
    comments,
    pendingCount: pendingCommentsCount,
    selectedComment,
    selectedCommentId,
    setSelectedCommentId,
    statusFilter: commentStatusFilter,
    setStatusFilter: setCommentStatusFilter,
    searchQuery: commentSearch,
    setSearchQuery: setCommentSearch,
    loading: loadingComments,
    syncing: syncingComments,
    draftingId,
    sendingId,
    dismissingId,
    hidingId,
    syncComments,
    generateDraft,
    sendReplies: sendCommentReplies,
    dismissComment,
    toggleHideComment,
  } = useChatComments(chatMode === 'comments');

  const activePsid =
    chatMode === 'comments' ? selectedComment?.customerPsid ?? null : selectedPsid;
  const activeName =
    chatMode === 'comments' ? selectedComment?.customerName ?? null : activeThread?.fullName;

  const commentPsid = chatMode === 'comments' ? selectedComment?.customerPsid ?? null : null;
  const commentDossier = useChatCustomerDossier({
    selectedPsid: commentPsid,
    threadName: selectedComment?.customerName ?? null,
    onLogsRefresh: refreshChats,
  });

  const activeDossier =
    chatMode === 'comments'
      ? commentDossier
      : {
          customerDetail,
          customerOrders,
          matchedCandidates,
          loadingCustomer,
          linkingAccount,
          savingNotes,
          saveCustomerNotes,
          updateCustomer,
          linkToCustomerAccount,
          unlinkAccount,
          dismissCandidate,
          reloadDossier,
        };

  const threadPsids = useMemo(() => threads.map((t) => t.psid), [threads]);
  const {
    badges: pancakeBadges,
    pancakeContext,
    loadingPancakeContext,
    refreshPancakeContext,
  } = useChatPancakeContext(activePsid, threadPsids);

  const {
    draft: chatbotDraft,
    sessionInfo: chatbotSession,
    generating: generatingDraft,
    generateDraft: generateInboxDraft,
    markCopied,
    dismissDraft,
    togglePause,
  } = useChatDraft(chatMode === 'inbox' ? selectedPsid : null);

  const handleOpenComment = (commentId: string) => {
    setSelectedCommentId(commentId);
    setChatMode('comments');
  };

  const handleOpenInboxChat = (psid: string) => {
    selectConversation(psid);
    setChatMode('inbox');
  };

  return (
    <div className="flex flex-col h-[calc(100vh-5.5rem)] max-w-[1600px] mx-auto py-3 px-2 sm:px-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Live Chat &amp; CRM
            </h2>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
              Pancake Mode
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Unified omnichannel live chat, Facebook post comments, ad attribution, and customer dossier.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Inbox vs Comments Switcher */}
          <div className="flex p-0.5 bg-muted/70 rounded-xl border border-border text-xs font-semibold">
            <button
              type="button"
              onClick={() => setChatMode('inbox')}
              className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-all ${
                chatMode === 'inbox' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 text-blue-500" />
              <span>Inbox</span>
            </button>
            <button
              type="button"
              onClick={() => setChatMode('comments')}
              className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-all ${
                chatMode === 'comments' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5 text-amber-500" />
              <span>Comments</span>
              {pendingCommentsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  {pendingCommentsCount}
                </span>
              )}
            </button>
          </div>

          <AddOrderDialog onOrderAdded={() => activeDossier.reloadDossier()} />
          <button
            type="button"
            onClick={() => (chatMode === 'comments' ? void syncComments(true) : refreshChats())}
            disabled={chatMode === 'comments' ? syncingComments : loadingChats}
            className="p-2 bg-card hover:bg-muted border border-border text-foreground rounded-xl transition-all shadow-2xs disabled:opacity-50"
            title={chatMode === 'comments' ? 'Sync Facebook comments' : 'Refresh conversations'}
          >
            <RefreshCw
              className={`w-4 h-4 ${
                (chatMode === 'comments' ? syncingComments : loadingChats) ? 'animate-spin text-blue-500' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {/* 3-Column Pancake Command Center */}
      <div className="flex-1 bg-card border border-border rounded-3xl overflow-hidden shadow-xl flex min-h-0">
        {/* Col 1 */}
        {chatMode === 'comments' ? (
          <div className="w-80 md:w-88 border-r border-border flex flex-col bg-card/60 shrink-0 h-full">
            <ChatCommentsList
              comments={comments}
              selectedId={selectedCommentId}
              onSelect={setSelectedCommentId}
              statusFilter={commentStatusFilter}
              onStatusFilterChange={setCommentStatusFilter}
              searchQuery={commentSearch}
              onSearchChange={setCommentSearch}
              loading={loadingComments}
              syncing={syncingComments}
              onSync={() => void syncComments(true)}
            />
          </div>
        ) : (
          <ChatSidebar
            threads={threads}
            selectedPsid={selectedPsid}
            onSelect={selectConversation}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            filterTab={filterTab}
            onFilterChange={setFilterTab}
            loading={loadingChats}
            isRealtimeActive={isRealtimeActive}
            pancakeBadges={pancakeBadges}
          />
        )}

        {/* Col 2 */}
        <div className="flex-1 flex flex-col min-w-0 bg-background h-full">
          {chatMode === 'comments' ? (
            <ChatCommentWorkspace
              comment={selectedComment}
              drafting={Boolean(selectedComment && draftingId === selectedComment.id)}
              sending={Boolean(selectedComment && sendingId === selectedComment.id)}
              dismissing={Boolean(selectedComment && dismissingId === selectedComment.id)}
              hiding={Boolean(selectedComment && hidingId === selectedComment.id)}
              onGenerateDraft={generateDraft}
              onSendReplies={sendCommentReplies}
              onDismiss={dismissComment}
              onToggleHide={toggleHideComment}
              onOpenInboxChat={handleOpenInboxChat}
            />
          ) : selectedPsid ? (
            <>
              <ChatMessageThread
                thread={activeThread}
                messages={activeMessages}
                customerDetail={customerDetail}
                pancakeContext={pancakeContext}
                onOpenComment={handleOpenComment}
              />
              <ChatbotDraftBanner
                psid={selectedPsid}
                draft={chatbotDraft}
                sessionInfo={chatbotSession}
                generating={generatingDraft}
                onGenerate={generateInboxDraft}
                onCopy={markCopied}
                onInsertIntoChat={(text) => setInjectedDraft({ id: Date.now(), text })}
                onDismiss={dismissDraft}
                onTogglePause={togglePause}
                onOrderCreated={() => reloadDossier()}
              />
              <ChatComposer
                onSendMessage={sendReply}
                injectedDraft={injectedDraft}
                onOpenProductLink={() => setProductLinkOpen(true)}
              />
              <SendProductLinkDialog
                open={productLinkOpen}
                onOpenChange={setProductLinkOpen}
                psid={selectedPsid}
                customerId={customerDetail?.id ?? null}
                customerName={activeThread?.fullName ?? null}
                onInsertLink={(text) => setInjectedDraft({ id: Date.now(), text })}
                onSent={() => refreshChats()}
              />
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
              <MessageSquare className="w-12 h-12 mb-3 opacity-20" />
              <h3 className="font-bold text-sm text-foreground">Select a conversation</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Choose a conversation from the left sidebar to start chatting.
              </p>
            </div>
          )}
        </div>

        {/* Col 3: Right Customer CRM Profile & Orders Dossier */}
        <CustomerProfilePanel
          psid={activePsid}
          threadName={activeName}
          customerDetail={activeDossier.customerDetail}
          orders={activeDossier.customerOrders}
          matchedCandidates={activeDossier.matchedCandidates}
          loading={activeDossier.loadingCustomer}
          linkingAccount={activeDossier.linkingAccount}
          savingNotes={activeDossier.savingNotes}
          onSaveNotes={activeDossier.saveCustomerNotes}
          onUpdateCustomer={activeDossier.updateCustomer}
          onLinkToCustomerAccount={activeDossier.linkToCustomerAccount}
          onUnlinkAccount={activeDossier.unlinkAccount}
          onDismissCandidate={activeDossier.dismissCandidate}
          onReloadDossier={activeDossier.reloadDossier}
          onUseDraft={(text) => {
            setChatMode('inbox');
            setInjectedDraft({ id: Date.now(), text });
          }}
          pancakeContext={pancakeContext}
          loadingPancakeContext={loadingPancakeContext}
          onRefreshPancakeContext={() => void refreshPancakeContext()}
          onOpenComment={handleOpenComment}
        />
      </div>
    </div>
  );
}

export default function ChatHistoryPage() {
  return (
    <Suspense fallback={null}>
      <ChatHistoryContent />
    </Suspense>
  );
}
