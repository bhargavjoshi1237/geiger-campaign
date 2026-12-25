"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { featureTagGroups } from "@/lib/data/merge_fields";
import { getBrandKit } from "@/lib/supabase/brand_kits";
import { listCatalogItems, listCatalogs } from "@/lib/supabase/catalogs";
import { listContentBlocks } from "@/lib/supabase/content_blocks";
import { listCoupons } from "@/lib/supabase/coupons";
import { listCustomFields } from "@/lib/supabase/custom_fields";
import { listObjectTypes } from "@/lib/supabase/custom_objects";
import { listRecommendationRules } from "@/lib/supabase/recommendation_rules";
import { mergeTagGroups } from "@/lib/email/merge_tags";

// Coupons, product blocks, custom objects and catalogs as merge tag groups. A catalog's tags need an item, so its
// newest one stands in as the example.
async function loadFeatureGroups(projectId) {
  const [coupons, rules, objectTypes, catalogs] = await Promise.all([listCoupons(projectId), listRecommendationRules(projectId), listObjectTypes(projectId), listCatalogs(projectId)]);
  const filled = (catalogs ?? []).filter((c) => c.itemCount > 0);
  const items = await Promise.all(filled.map((c) => listCatalogItems(projectId, c.id, { limit: 1 })));
  const sampleItems = Object.fromEntries(filled.flatMap((c, i) => (items[i]?.[0] ? [[c.id, items[i][0].externalId]] : [])));
  return featureTagGroups({ coupons: coupons ?? [], rules: rules ?? [], objectTypes: objectTypes ?? [], catalogs: filled, sampleItems });
}

// What every builder surface needs besides the document: the brand kit (preview fidelity), merge fields
// (contact, custom fields, store and data tags) and the project's saved content blocks.
export function useBuilderResources(projectId) {
  const [state, setState] = useState({ loadedFor: null, brand: null, customFields: [], featureGroups: [], savedBlocks: [] });

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    Promise.all([getBrandKit(projectId), listCustomFields(projectId), listContentBlocks(projectId), loadFeatureGroups(projectId)]).then(([brand, fields, blocks, featureGroups]) => {
      if (!alive) return;
      setState({ loadedFor: projectId, brand: brand || null, customFields: fields ?? [], featureGroups, savedBlocks: blocks ?? [] });
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const groups = useMemo(() => mergeTagGroups(state.customFields, state.featureGroups), [state.customFields, state.featureGroups]);

  const setSavedBlocks = useCallback(
    (fn) => setState((s) => ({ ...s, savedBlocks: typeof fn === "function" ? fn(s.savedBlocks) : fn })),
    [],
  );

  return {
    loading: state.loadedFor !== projectId,
    brand: state.brand,
    customFields: state.customFields,
    savedBlocks: state.savedBlocks,
    groups,
    setSavedBlocks,
  };
}

export default useBuilderResources;
