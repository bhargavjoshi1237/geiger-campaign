"use client";

import React from "react";
import { ArrowRight, Hourglass, KeyRound, Target } from "lucide-react";

import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { Button, EmptyState, ScreenHeader, SectionCard } from "@geiger/ui";
import { useRbac } from "@/context/rbac-context";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { canOpenTab } from "@/lib/workspace/nav";
import { getTab } from "@/lib/workspace/tabs";

const META_APP = "A Meta developer app that Meta has reviewed and approved";
const META_ADS = "A Meta ad account you can manage";
const TELEGRAM_BOT = "A Telegram bot token, free from BotFather";
const WHATSAPP = "A WhatsApp Business account";
const TWILIO = "A Twilio account with a registered number";

// What each Later tab will do, what it needs first, and what already covers part of it: [text, tab].
const LATER_COPY = {
  // Automations
  "Social Triggers": {
    does: "Start an automation when someone follows, comments on, mentions or messages one of your social accounts.",
    needs: [META_APP, "Social accounts connected to this project"],
  },

  // Channels
  Instagram: {
    does: "Connect an Instagram business account to send and answer direct messages.",
    needs: [META_APP, "An Instagram business account linked to a Facebook Page"],
  },
  Messenger: {
    does: "Connect a Facebook Page to send and answer Messenger conversations.",
    needs: [META_APP, "A Facebook Page you manage"],
  },
  Telegram: {
    does: "Connect a Telegram bot to message the people who start a chat with it.",
    needs: [TELEGRAM_BOT],
  },
  TikTok: {
    does: "Connect a TikTok business account to answer its direct messages.",
    needs: [
      "A TikTok developer app with partner approval",
      "A TikTok business account outside the EEA, Switzerland and the UK, where TikTok doesn't offer this",
    ],
  },
  RCS: {
    does: "Send RCS messages with pictures, buttons and suggested replies.",
    needs: ["A Google RCS Business Messaging agent and its service account key", "Approval from the phone carriers"],
  },

  // Chat Automation
  "Comment-to-DM": {
    does: "Answer comments on your posts with a private message.",
    needs: [META_APP],
  },
  "Keyword Triggers": {
    does: "Send an automatic reply when an incoming message contains a word you choose.",
    needs: [`${TELEGRAM_BOT}, or a connected Meta or WhatsApp account`],
  },
  "Story & Mentions": {
    does: "Reply when someone answers your Instagram story or mentions you in theirs.",
    needs: [META_APP, "An Instagram business account"],
  },
  "DM Flows": {
    does: "Build chat conversations with questions, buttons and branches.",
    needs: ["An editor screen, which isn't built yet", "A connected chat channel, such as a Telegram bot"],
  },
  Sequences: {
    does: "Send timed follow-up messages to people who opted in to a chat channel.",
    needs: ["An editor screen, which isn't built yet", "A connected chat channel, such as a Telegram bot"],
  },
  "AI Agent": {
    does: "Let an AI model answer common questions in chat and pass the rest to a person.",
    needs: ["An editor screen, which isn't built yet", "An AI model key set on the server"],
  },
  "Entry Points": {
    does: "Make links and QR codes that open a chat with you.",
    needs: ["An editor screen, which isn't built yet", "A connected chat channel, such as a Telegram bot"],
  },
  "Handover Rules": {
    does: "Decide when a chat moves from automatic replies to a person on your team.",
    needs: ["An editor screen, which isn't built yet", "At least one chat automation to hand over from"],
  },

  // Broadcasts
  "Broadcast Campaigns": {
    does: "Send one message to many people over WhatsApp, SMS or RCS, using approved templates.",
    needs: ["A WhatsApp Business account with approved templates, or a Twilio account for SMS"],
    today: ["All Campaigns can already send SMS and WhatsApp once that channel is connected.", "All Campaigns"],
  },
  "Message Templates": {
    does: "Write message templates for every channel and send them for approval in one place.",
    needs: [WHATSAPP],
    today: ["WhatsApp templates can already be written and submitted on the WhatsApp screen.", "WhatsApp"],
  },
  "Opt-In & Consent": {
    does: "Show who agreed to hear from you on each channel, with the proof for each.",
    needs: ["A screen over the consent records Campaign already keeps"],
    today: ["Each contact's page already shows their own consent.", "Contacts"],
  },
  "Sender Registry": {
    does: "Keep your phone numbers and sender names, with their registration status, in one list.",
    needs: [TWILIO],
    today: ["Your SMS numbers are listed on the SMS screen.", "SMS"],
  },
  "Quality & Limits": {
    does: "Show each sender's quality rating and how many messages it may send a day.",
    needs: [`${WHATSAPP} or an SMS number that is already sending`],
  },
  "Message Costs": {
    does: "Track what SMS, WhatsApp and RCS messages cost, by channel and country.",
    needs: ["The prices your providers charge you", "A connected SMS or WhatsApp account"],
    today: ["Billing already shows the message costs your providers report.", "Billing"],
  },

  // Social
  "Social Accounts": {
    does: "Connect the social profiles your team posts from and answers on.",
    needs: [META_APP, "For Telegram, only a bot token"],
  },
  Publishing: {
    does: "Show scheduled, published and failed social posts in one list.",
    needs: ["Social accounts connected to this project"],
  },
  "Post Composer": {
    does: "Write a post once and send it to each connected network.",
    needs: ["Social accounts connected to this project"],
  },
  "Social Calendar": {
    does: "Plan social posts on a month view and drag them to another day.",
    needs: ["Social accounts connected to this project"],
  },
  Comments: {
    does: "Read, answer and hide comments from your connected accounts.",
    needs: [META_APP],
  },
  "Moderation Rules": {
    does: "Hide or flag comments that match rules you set.",
    needs: [META_APP],
  },
  Listening: {
    does: "Collect Instagram posts that use your hashtags or mention you.",
    needs: [META_APP, "Meta's approval to search hashtags"],
  },
  "Social Analytics": {
    does: "Track reach, engagement and followers for each social account.",
    needs: ["Social accounts connected to this project"],
  },

  // Communities
  "WhatsApp Channels": {
    does: "Plan posts for a WhatsApp Channel and remind someone to publish them.",
    needs: ["A WhatsApp Channel you run. WhatsApp doesn't let other apps post there, so a person always does the posting"],
  },
  "Instagram Broadcasts": {
    does: "Plan posts for an Instagram broadcast channel and remind someone to publish them.",
    needs: ["A broadcast channel you run. Instagram doesn't let other apps post there, so a person always does the posting"],
  },
  "Telegram Channels": {
    does: "Publish and schedule posts in your Telegram channels.",
    needs: [TELEGRAM_BOT, "The bot added as an admin of the channel"],
  },
  Groups: {
    does: "Welcome new members of a Telegram group and remove spam by rule.",
    needs: [TELEGRAM_BOT, "The bot added as an admin of the group"],
  },
  "Member Growth": {
    does: "Show how your channels and groups grow, and which join links bring people in.",
    needs: ["At least one connected channel or group"],
  },

  // Ads
  "Ad Campaigns": {
    does: "See your Meta ad campaigns, pause or resume them, and set rules for when to.",
    needs: [META_ADS],
  },
  "Click-to-Message": {
    does: "Run ads that open a WhatsApp, Messenger or Instagram chat.",
    needs: [META_ADS, "A Facebook Page or WhatsApp number to receive the chats"],
  },
  "Lead Ads": {
    does: "Add people who fill in a Meta lead form to your contacts.",
    needs: [META_ADS, META_APP],
    today: ["Forms already collect leads on your own site or on a hosted page.", "Forms"],
  },
  "Audience Sync": {
    does: "Keep a Meta custom audience matched to one of your segments.",
    needs: [`${META_ADS}, with Meta's custom audience terms accepted`],
  },
  "Conversions API": {
    does: "Send orders and sign-ups back to Meta so its ads can learn from them.",
    needs: ["A Meta dataset ID and access token from Events Manager"],
  },
  "Creative Library": {
    does: "Keep ad pictures, videos and texts ready to reuse.",
    needs: ["The other Ads tabs, which would use it"],
    today: ["Pictures and videos can already be kept in the Asset Library.", "Asset Library"],
  },
  "Ad Comments": {
    does: "Answer and hide comments under your running ads.",
    needs: [META_ADS, META_APP],
  },

  // Inbox
  "Instagram DM": {
    does: "Answer Instagram direct messages from the shared inbox.",
    needs: [META_APP, "An Instagram business account"],
  },
  "Messenger Inbox": {
    does: "Answer Facebook Messenger chats from the shared inbox.",
    needs: [META_APP, "A Facebook Page you manage"],
  },
  "Comment Inbox": {
    does: "Handle social comments as conversations your team can pick up.",
    needs: [META_APP],
  },
  Assignments: {
    does: "Share new conversations between teammates by rule, and track reply times.",
    needs: ["More connected inbox channels, so there is something to share out"],
    today: ["You can already assign a conversation to a teammate by hand.", "Conversations"],
  },

  // Transactional
  "SMTP Relay": {
    does: "Let your own software send email through Campaign over SMTP.",
    needs: ["A mail server that stays on all the time. The hosting Campaign runs on can't do that"],
    today: ["The Email API already sends email from your own software.", "Email API"],
  },

  // Deliverability
  "Sending Domains": {
    does: "Send campaigns from your own domain instead of the shared Geiger address.",
    needs: ["An email plan that allows many customer domains", "Access to your domain's DNS settings"],
    today: ["Email leaves from a shared Geiger address, with your name on it and replies going to your own address. Set both in General.", "General"],
  },
  Authentication: {
    does: "Check the SPF, DKIM and DMARC records of your own sending domain.",
    needs: ["Sending Domains, since email doesn't leave from your own domain yet"],
  },
  "Dedicated IPs": {
    does: "Send from an IP address no other sender uses.",
    needs: ["A dedicated IP from the email provider", "Steady, high sending volume. Small senders do better on shared IPs"],
  },
};

// An honest page for a Later tab: what it will do and what it needs. Also the fallback for a tab with no screen.
export function ComingSoonScreen({ title = "Screen" }) {
  const { can } = useRbac();
  const { setTab } = useWorkspaceUrl();
  const copy = LATER_COPY[title];

  if (!copy) {
    return (
      <MainScreenWrapper>
        <EmptyState
          icon={Hourglass}
          title={`${title} isn't available`}
          description="There is no screen behind this link."
          action={<Button variant="outline" onClick={() => setTab("Overview")}>Go to Overview</Button>}
        />
      </MainScreenWrapper>
    );
  }

  const [todayText, todayTab] = copy.today || [];
  const section = getTab(title)?.section;

  return (
    <MainScreenWrapper>
      <ScreenHeader title={title} description={`Not ready to use yet.${section ? ` Part of ${section}.` : ""}`} />

      <div className="max-w-3xl space-y-4">
        <SectionCard title={<Heading icon={Target}>What it will do</Heading>}>
          <p className="text-sm text-muted-foreground">{copy.does}</p>
        </SectionCard>

        <SectionCard title={<Heading icon={KeyRound}>What it needs first</Heading>}>
          <ul className="space-y-2 text-sm text-muted-foreground">
            {copy.needs.map((need) => (
              <li key={need} className="flex gap-2.5">
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-text-tertiary" aria-hidden="true" />
                <span>{need}.</span>
              </li>
            ))}
          </ul>
        </SectionCard>

        {todayText ? (
          <SectionCard title={<Heading icon={ArrowRight}>What you can use now</Heading>}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">{todayText}</p>
              {canOpenTab(todayTab, can) ? (
                <Button variant="outline" size="sm" className="shrink-0 self-start" onClick={() => setTab(todayTab)}>
                  Open {todayTab}
                </Button>
              ) : null}
            </div>
          </SectionCard>
        ) : null}
      </div>
    </MainScreenWrapper>
  );
}

function Heading({ icon: Icon, children }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Icon className="h-4 w-4 text-text-secondary" aria-hidden="true" /> {children}
    </span>
  );
}

export default ComingSoonScreen;
