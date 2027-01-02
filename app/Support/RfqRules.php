<?php

namespace App\Support;

/**
 * Fixed RFQ values from the spec: category -> sub -> type, and where each type's items come from.
 */
final class RfqRules
{
    public const INTERNATIONAL = 'international';
    public const DOMESTIC = 'domestic';
    public const INVENTORY = 'inventory';
    public const OTHER = 'other';

    public const CATEGORIES = [self::INTERNATIONAL, self::DOMESTIC, self::INVENTORY, self::OTHER];

    public const SUB_SHIPMENT = 'shipment';
    public const SUB_OPPORTUNITY = 'opportunity';
    public const SUB_RESALE = 'resale';
    public const SUB_SELF_CONSUMABLE = 'self_consumable';
    public const SUB_SOFT_DIGITAL = 'soft_digital';

    public const TYPE_MATERIAL = 'material';
    public const TYPE_OTHER_OPERATIONAL = 'other_operational';
    public const TYPE_TRACKABLE = 'trackable';
    public const TYPE_CONSUMABLE = 'consumable';
    public const TYPE_SOFT_DIGITAL = 'soft_digital';

    /** Allowed sub values per category (other has none). */
    public const SUBS = [
        self::INTERNATIONAL => [self::SUB_SHIPMENT, self::SUB_OPPORTUNITY],
        self::DOMESTIC => [self::SUB_SHIPMENT, self::SUB_OPPORTUNITY],
        self::INVENTORY => [self::SUB_RESALE, self::SUB_SELF_CONSUMABLE, self::SUB_SOFT_DIGITAL],
        self::OTHER => [],
    ];

    /** Allowed types per sub (other uses the 'other' key). */
    public const TYPES = [
        self::INTERNATIONAL => [self::TYPE_MATERIAL, self::TYPE_OTHER_OPERATIONAL],
        self::DOMESTIC => [self::TYPE_MATERIAL, self::TYPE_OTHER_OPERATIONAL],
        self::SUB_RESALE => [self::TYPE_MATERIAL],
        self::SUB_SELF_CONSUMABLE => [self::TYPE_TRACKABLE, self::TYPE_CONSUMABLE],
        self::SUB_SOFT_DIGITAL => [self::TYPE_SOFT_DIGITAL],
        self::OTHER => [self::TYPE_OTHER_OPERATIONAL],
    ];

    public static function isDealCategory(string $category): bool
    {
        return in_array($category, [self::INTERNATIONAL, self::DOMESTIC], true);
    }

    /** Returns an error message for an invalid category/sub/type combination, or null. */
    public static function comboError(string $category, ?string $sub, ?string $type): ?string
    {
        if (self::isDealCategory($category)) {
            if (! in_array($sub, self::SUBS[$category], true)) {
                return 'Pick Shipment or Opportunity for this RFQ.';
            }
            $allowed = self::TYPES[$category];
        } elseif ($category === self::INVENTORY) {
            if (! in_array($sub, self::SUBS[$category], true)) {
                return 'Pick Resale, Self Consumable or Soft / Digital inventory.';
            }
            $allowed = self::TYPES[$sub];
        } else {
            if ($sub !== null && $sub !== '') {
                return 'Other RFQs do not use a sub category.';
            }
            $allowed = self::TYPES[self::OTHER];
        }

        return in_array($type, $allowed, true) ? null : 'This type is not valid for the selected category.';
    }

    /** Material items come from the Product Master; every other type from the Service Master. */
    public static function isMaterial(?string $type): bool
    {
        return $type === self::TYPE_MATERIAL;
    }

    /** International RFQs are in USD, every other category in INR. */
    public static function defaultCurrency(string $category): string
    {
        return $category === self::INTERNATIONAL ? 'USD' : 'INR';
    }

    /** Currency of a linked deal: the 3-letter code of its PI currency, else the category's default. */
    public static function dealCurrency(?string $piCurrency, string $category): string
    {
        return preg_match('/\b[A-Z]{3}\b/', strtoupper((string) $piCurrency), $m) ? $m[0] : self::defaultCurrency($category);
    }

    /** The service type a non-material RFQ type needs (matches Service::service_type). */
    public static function serviceTypeFor(string $type): ?string
    {
        return match ($type) {
            self::TYPE_SOFT_DIGITAL => 'soft_digital',
            self::TYPE_OTHER_OPERATIONAL => 'other_operational',
            self::TYPE_TRACKABLE, self::TYPE_CONSUMABLE => 'self_consumable',
            default => null,
        };
    }

    /** Deal sub -> the column that stores the deal id. */
    public static function dealColumn(string $sub): string
    {
        return $sub === self::SUB_SHIPMENT ? 'shipment_id' : 'opportunity_id';
    }
}
