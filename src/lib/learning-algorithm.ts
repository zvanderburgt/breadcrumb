import type {
  GroceryItem,
  ItemRelationship,
  LearnedBrand,
  Section,
  ShoppingTrip,
  StoreCategory,
} from "./types";
import { categorizeItem, getCategoryInfo, isStoreCategory } from "./category-mapper";

const BULK_CHECKOFF_WINDOW_MS = 2000;
const MIN_ITEM_APPEARANCES_FOR_REASSIGNMENT = 2;
const MIN_RELATIONSHIP_OCCURRENCES = 2;
const MIN_REASSIGNMENT_SCORE = 0.6;
const REASSIGNMENT_MARGIN = 1.5;

const DEFAULT_CATEGORY_POSITION: Record<StoreCategory, number> = {
  produce: 1,
  bakery: 2,
  deli: 3,
  meat: 4,
  seafood: 5,
  dairy: 6,
  frozen: 7,
  pantry: 8,
  canned: 9,
  condiments: 10,
  snacks: 11,
  beverages: 12,
  household: 13,
  "personal-care": 14,
  other: 15,
};
const SECTION_ORDER = Object.keys(DEFAULT_CATEGORY_POSITION) as StoreCategory[];

// The same key must be used for history, suggestions and neighbor lookups.
// Short words ("gas") and endings like "swiss" and "hummus" stay intact.
export function normalizeItemName(name: string): string {
  const normalized = name.toLowerCase().trim();
  if (
    normalized.length > 3 &&
    normalized.endsWith("s") &&
    !normalized.endsWith("ss") &&
    !normalized.endsWith("us")
  ) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

export class GroceryLearningAlgorithm {
  private readonly relationships: ItemRelationship[] = [];
  private readonly neighbors = new Map<string, Map<string, ItemRelationship>>();
  private readonly trips: ShoppingTrip[];
  private readonly history = new Map<string, { count: number; totalPosition: number }>();

  constructor(
    relationships: ItemRelationship[] = [],
    trips: ShoppingTrip[] = [],
  ) {
    // Both directions point at one owned record, exported once per pair.
    for (const relationship of relationships) {
      this.addRelationship({ ...relationship });
    }
    this.trips = [...trips];
    for (const trip of trips) this.indexTrip(trip);
  }

  private indexTrip(trip: ShoppingTrip): void {
    // A repeated grocery counts once per trip, at its first pickup position.
    const seen = new Set<string>();
    for (const { name, position } of trip.items) {
      if (seen.has(name)) continue;
      seen.add(name);
      const stats = this.history.get(name) ?? { count: 0, totalPosition: 0 };
      stats.count++;
      stats.totalPosition += position;
      this.history.set(name, stats);
    }
  }

  private addRelationship(relationship: ItemRelationship): void {
    const { item1, item2 } = relationship;
    this.relationships.push(relationship);
    for (const [name, neighbor] of [[item1, item2], [item2, item1]]) {
      const adjacent = this.neighbors.get(name) ?? new Map<string, ItemRelationship>();
      adjacent.set(neighbor, relationship);
      this.neighbors.set(name, adjacent);
    }
  }

  recordCheckoff(items: GroceryItem[]): boolean {
    const checkedItems = items
      .filter((item) => item.checked && item.checkedAt)
      .sort((a, b) => a.checkedAt! - b.checkedAt!);

    if (checkedItems.length < 2) return false;

    const now = Date.now();
    const trip: ShoppingTrip = {
      id: `trip-${now}`,
      date: now,
      items: checkedItems.map((item, position) => ({
        name: normalizeItemName(item.name),
        checkedAt: item.checkedAt!,
        position,
      })),
    };

    if (this.isDuplicateOfMostRecentTrip(trip)) return false;

    this.trips.push(trip);
    this.indexTrip(trip);

    // Pickups are sorted. Slide both inclusive time boundaries forward instead
    // of filtering the entire trip for every pair of neighboring groceries.
    let start = 0;
    let end = 0;
    for (let i = 0; i < trip.items.length - 1; i++) {
      const { name, checkedAt } = trip.items[i];
      while (trip.items[start].checkedAt < checkedAt - BULK_CHECKOFF_WINDOW_MS) start++;
      while (end < trip.items.length && trip.items[end].checkedAt <= checkedAt + BULK_CHECKOFF_WINDOW_MS) end++;
      const burstSize = end - start;
      if (burstSize < 6) {
        this.updateRelationship(name, trip.items[i + 1].name, 1 / burstSize);
      }
    }
    return true;
  }

  private isDuplicateOfMostRecentTrip(nextTrip: ShoppingTrip): boolean {
    const lastTrip = this.trips[this.trips.length - 1];
    if (!lastTrip || lastTrip.items.length !== nextTrip.items.length) return false;

    return nextTrip.items.every(({ name, checkedAt, position }, index) => {
      const prev = lastTrip.items[index];
      return prev.name === name && prev.checkedAt === checkedAt && prev.position === position;
    });
  }

  private updateRelationship(
    name1: string,
    name2: string,
    weightMultiplier: number,
  ): void {
    if (name1 === name2) return;

    const existing = this.neighbors.get(name1)?.get(name2);
    if (existing) {
      existing.strength = existing.strength * 0.75 + weightMultiplier * 0.25;
      existing.lastUpdated = Date.now();
      existing.coOccurrences = (existing.coOccurrences ?? 1) + 1;
    } else {
      const [item1, item2] = [name1, name2].sort();
      this.addRelationship({
        item1,
        item2,
        strength: weightMultiplier * 0.6,
        lastUpdated: Date.now(),
        coOccurrences: 1,
      });
    }
  }

  organizeList(
    items: GroceryItem[],
    learnedBrands?: LearnedBrand[],
    itemCategoryHints?: Record<string, StoreCategory>,
  ): Section[] {
    if (items.length === 0) return [];

    const categorizedItems = new Map<StoreCategory, GroceryItem[]>();
    // Only neighbor lookups use the shared name. "Orange" and "Oranges"
    // normalize alike but can carry different explicit categories.
    const baseCategoryByItem = new Map<string, StoreCategory>();
    const placements = items.map((item) => {
      const normalizedName = normalizeItemName(item.name);
      // Sheet cells and restored hints may not be valid section IDs.
      const exactHint = itemCategoryHints?.[item.name.toLowerCase().trim()];
      const hint = isStoreCategory(exactHint) ? exactHint : itemCategoryHints?.[normalizedName];
      const override = isStoreCategory(item.category) ? item.category : hint;
      const locked = isStoreCategory(override);
      const baseCategory = locked ? override : categorizeItem(item.name, learnedBrands);
      baseCategoryByItem.set(normalizedName, baseCategory);
      return { item, normalizedName, baseCategory, locked };
    });

    for (const { item, normalizedName, baseCategory, locked } of placements) {
      const category = locked
        ? baseCategory
        : this.getLearnedCategory(normalizedName, baseCategory, baseCategoryByItem);
      const group = categorizedItems.get(category) ?? [];
      group.push(item);
      categorizedItems.set(category, group);
    }

    const sections: Section[] = [];
    for (const category of SECTION_ORDER) {
      const categoryItems = categorizedItems.get(category);
      if (!categoryItems) continue;

      const categoryInfo = getCategoryInfo(category);
      sections.push({
        id: category,
        name: categoryInfo.name,
        icon: categoryInfo.icon,
        items: this.sortItemsWithinSection(categoryItems),
        ...this.getSectionStats(category, categoryItems),
        isLearned: false,
      });
    }

    if (this.trips.length >= 2) {
      sections.sort((a, b) => a.averagePosition - b.averagePosition);
    }

    return sections;
  }

  private getLearnedCategory(
    normalizedItemName: string,
    baseCategory: StoreCategory,
    baseCategoryByItem: Map<string, StoreCategory>,
  ): StoreCategory {
    const count = this.history.get(normalizedItemName)?.count ?? 0;
    if (count < MIN_ITEM_APPEARANCES_FOR_REASSIGNMENT) return baseCategory;

    const neighbors = this.neighbors.get(normalizedItemName);
    if (!neighbors) return baseCategory;

    const affinityByCategory = new Map<StoreCategory, number>();
    for (const [neighborName, rel] of neighbors) {
      if ((rel.coOccurrences ?? 1) < MIN_RELATIONSHIP_OCCURRENCES) continue;
      const neighborCategory =
        baseCategoryByItem.get(neighborName) ??
        this.categorizeNormalizedName(neighborName);
      const evidenceBoost = Math.min(1, (rel.coOccurrences ?? 1) / 3);
      const score = rel.strength * evidenceBoost;
      affinityByCategory.set(
        neighborCategory,
        (affinityByCategory.get(neighborCategory) ?? 0) + score,
      );
    }

    let topCategory = baseCategory;
    let topScore = affinityByCategory.get(baseCategory) ?? 0;

    for (const [category, score] of affinityByCategory.entries()) {
      if (score > topScore) {
        topCategory = category;
        topScore = score;
      }
    }

    if (topScore < MIN_REASSIGNMENT_SCORE) return baseCategory;
    const baseScore = affinityByCategory.get(baseCategory) ?? 0;
    if (baseScore > 0 && topScore < baseScore * REASSIGNMENT_MARGIN) {
      return baseCategory;
    }

    return topCategory;
  }

  private categorizeNormalizedName(name: string): StoreCategory {
    const direct = categorizeItem(name);
    if (direct !== "other") {
      return direct;
    }
    // Normalization strips a plural "s", which can break keyword matches
    // (e.g. "pea" no longer contains keyword "peas"). Retry the plural form.
    return categorizeItem(`${name}s`);
  }

  private sortItemsWithinSection(items: GroceryItem[]): GroceryItem[] {
    const unchecked = items.filter((item) => !item.checked);
    const checked = items.filter((item) => item.checked);

    if (this.trips.length < 2) {
      return [
        ...unchecked.sort((a, b) => a.name.localeCompare(b.name)),
        ...checked.sort((a, b) => a.name.localeCompare(b.name)),
      ];
    }

    unchecked.sort((a, b) => {
      const posA = this.getItemAveragePosition(a.name);
      const posB = this.getItemAveragePosition(b.name);
      return posA - posB || a.name.localeCompare(b.name);
    });

    return [...unchecked, ...checked];
  }

  private getItemAveragePosition(itemName: string): number {
    const stats = this.history.get(normalizeItemName(itemName));
    return stats ? stats.totalPosition / stats.count : 999;
  }

  private getSectionStats(category: StoreCategory, items: GroceryItem[]) {
    let totalPosition = 0;
    let count = 0;
    let repeatItems = 0;
    for (const item of items) {
      const stats = this.history.get(normalizeItemName(item.name));
      if (!stats) continue;
      const position = stats.totalPosition / stats.count;
      if (position < 999) {
        totalPosition += position;
        count++;
      }
      if (stats.count >= 2) repeatItems++;
    }

    return {
      averagePosition: count ? totalPosition / count : DEFAULT_CATEGORY_POSITION[category],
      confidence: 0.3 + (repeatItems / items.length) * 0.7,
    };
  }

  exportData() {
    return {
      relationships: this.relationships.map((relationship) => ({ ...relationship })),
      trips: [...this.trips],
    };
  }
}
