"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, StoreIcon, Unlink } from "lucide-react";
import { Badge, Button, Field, Progress, SectionCard, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SettingsList, SettingRow } from "@geiger/ui";
import { apiDelete } from "@/lib/api/client";
import { couponTag } from "@/lib/data/merge_fields";
import { OUTLINE_BUTTON, PLATFORM_MAP } from "../constants";
import { ConfirmDialog, CopyField, ReadOnly } from "../commerce_ui";
import { useCommerceFormat } from "../use_commerce_format";
import { useCouponPush } from "./push_runner";

// Stores whose API lets Geiger create discounts.
export const couponStores = (stores) => stores.filter((s) => s.connection?.connectedAt && s.connection.canCreateCoupons);

const platformName = (platform) => PLATFORM_MAP[platform]?.label || "your store";

export async function removeCouponFromStore(projectId, coupon) {
  const res = await apiDelete(`/api/projects/${projectId}/commerce/coupons/${coupon.id}/store`);
  if (!res.ok) return res;
  const where = coupon.storeSync?.storeName || "the store";
  if (res.data.removed) return { ok: true, message: `Taken out of ${where}.` };
  if (res.data.stays) return { ok: true, warning: `The codes are still in ${where}. Delete them there if they should stop working.` };
  return { ok: true, warning: `Geiger couldn't take it out of ${where}. Check there and delete it yourself.` };
}

// Whether checkout knows this code: create it in a connected store, or say plainly that it's only in Geiger.
export function CouponStoreSection({ projectId, coupon, stores, codes, canEdit, onPush, onUnlinked }) {
  const { count, formatDateTime } = useCommerceFormat();
  const push = useCouponPush(coupon.id);
  const usable = couponStores(stores);
  const [choice, setChoice] = useState("");
  const [removing, setRemoving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const sync = coupon.storeSync || null;
  const storeId = choice || (usable.some((s) => s.id === coupon.storeId) ? coupon.storeId : usable[0]?.id || "");
  const target = usable.find((s) => s.id === storeId);
  const noCodes = coupon.uniqueCodes && !codes?.total;
  const waiting = coupon.uniqueCodes ? codes?.waiting || 0 : 0;

  const remove = async () => {
    setRemoving(true);
    const res = await removeCouponFromStore(projectId, coupon);
    setRemoving(false);
    setConfirm(false);
    if (!res.ok) return toast.error(res.error);
    if (res.warning) toast.warning(res.warning);
    else toast.success(res.message);
    return onUnlinked();
  };

  const progress = push.working && push.total ? <Progress value={Math.round((push.pushed / push.total) * 100)} className="h-1.5 bg-surface-hover" /> : null;

  return (
    <div className="space-y-6">
      {sync ? (
        <SectionCard
          bare
          title={`In ${sync.storeName}`}
          description={sync.error && sync.status !== "live" ? "The store didn't take this coupon yet." : `${platformName(sync.platform)} accepts it at checkout. Changes you save here are sent there too.`}
          action={<Badge variant={sync.error ? "warning" : "success"}>{sync.error ? "Needs attention" : coupon.status === "paused" ? "Paused" : "Live"}</Badge>}
        >
          <SettingsList>
            {sync.error ? <SettingRow title="Last problem" description={sync.error} /> : null}
            <SettingRow title="Last sent" description="When Geiger last updated the store." control={<ReadOnly>{formatDateTime(sync.syncedAt)}</ReadOnly>} />
            {coupon.uniqueCodes ? (
              <SettingRow
                title="Codes in the store"
                description={waiting ? `${count(waiting)} still have to go over. Emails only give out codes the store knows.` : "Emails only give out codes the store knows."}
                control={<ReadOnly>{codes ? `${count(push.working ? push.pushed : codes.pushed)} of ${count(codes.total)}` : "—"}</ReadOnly>}
              />
            ) : null}
          </SettingsList>
          {sync.notes?.length ? (
            <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-text-secondary">
              {sync.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          ) : null}
          {progress ? <div className="mt-4">{progress}</div> : null}
          {canEdit ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={push.working} onClick={() => onPush(sync.storeId)}>
                {push.working ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} {push.working ? "Sending" : "Send again"}
              </Button>
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={push.working || removing} onClick={() => setConfirm(true)}>
                <Unlink className="h-4 w-4" /> Take out of the store
              </Button>
            </div>
          ) : null}
        </SectionCard>
      ) : (
        <SectionCard bare title="Only in Geiger" description="Checkout doesn't know this code yet. Create it in your store, or shoppers will be told it isn't valid." action={<Badge variant="warning">Not in a store</Badge>}>
          {!usable.length ? (
            <p className="text-sm text-text-secondary">
              Geiger can create codes in a Shopify or WooCommerce store that is connected with its API keys, and may create discounts. Set that up under Stores, or add the code in your store&apos;s own admin.
            </p>
          ) : canEdit ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Store" className="min-w-[220px]">
                  <Select value={storeId} onValueChange={setChoice}>
                    <SelectTrigger className="w-full"><SelectValue placeholder="Pick a store" /></SelectTrigger>
                    <SelectContent>
                      {usable.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
                <Button disabled={!target || noCodes || push.working} onClick={() => onPush(storeId)}>
                  {push.working ? <Loader2 className="h-4 w-4 animate-spin" /> : <StoreIcon className="h-4 w-4" />} Create in {target ? platformName(target.platform) : "store"}
                </Button>
              </div>
              {progress}
              <p className="text-xs text-text-tertiary">
                {noCodes ? "Generate codes first, then create them in the store." : coupon.kind === "fixed" && target ? `The amount is taken off in the store's currency (${target.currency}).` : "Limits, dates and the minimum subtotal go along with it."}
              </p>
            </div>
          ) : (
            <p className="text-sm text-text-secondary">Someone who can edit commerce can create it in your store.</p>
          )}
        </SectionCard>
      )}

      <SectionCard bare title="Use it in a message" description={coupon.uniqueCodes ? "Paste this tag into an email, text or automation. Each contact gets their own code, always the same one." : "Paste this tag into an email, text or automation. It turns into the code."}>
        <CopyField value={`{{${couponTag(coupon)}}}`} label="Message tag" />
        <p className="mt-2 text-xs text-text-tertiary">
          Add words after a bar for when there is no code to give: <span className="font-mono">{`{{${couponTag(coupon)}|ask us for a code}}`}</span>. Without them, that contact doesn&apos;t get the message.
        </p>
      </SectionCard>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Take out of the store"
        description={`Delete ${coupon.code} from ${sync?.storeName || "the store"}? Shoppers can't use it any more. It stays in Geiger.`}
        confirmLabel="Take out"
        icon={Unlink}
        pending={removing}
        onConfirm={remove}
      />
    </div>
  );
}
