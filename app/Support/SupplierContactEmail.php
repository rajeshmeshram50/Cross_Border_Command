<?php

namespace App\Support;

use App\Models\Vendor;
use Illuminate\Support\Facades\DB;

/**
 * Supplier contact-person email rules:
 *  1. A supplier's email (vendors.primary_email) is unique            – EmailGuard 'vendor' scope.
 *  2. No two contact persons of the same supplier share an email.
 *  3. A contact email used by one supplier cannot be used by any other supplier
 *     (its contacts, its primary email, or a New Supplier record).
 * Emails are compared lower-cased and trimmed. Soft-deleted suppliers are ignored.
 */
final class SupplierContactEmail
{
    /**
     * @param Vendor|null $vendor          The supplier being edited (null for a supplier not yet created, e.g. bulk import).
     * @param int|null    $exceptAddressId The contact row being updated (excluded from the check).
     * @param bool        $replacingPrimary True when the primary contact is being re-saved (the old primary row is replaced).
     * @return string|null Error message, or null when the email is free.
     */
    public static function conflict(?Vendor $vendor, ?int $clientId, ?string $email, ?int $exceptAddressId = null, bool $replacingPrimary = false): ?string
    {
        $needle = EmailGuard::normalise($email);
        if ($needle === '') return null;

        $vendorId = $vendor?->getKey();

        // Rule 2 – same supplier.
        if ($vendorId) {
            $dupInSame = DB::table('vendor_addresses')
                ->where('vendor_id', $vendorId)
                ->whereRaw('lower(trim(email)) = ?', [$needle])
                ->when($exceptAddressId, fn ($q) => $q->where('id', '!=', $exceptAddressId))
                ->when($replacingPrimary, fn ($q) => $q->where('is_primary', false))
                ->exists();
            if ($dupInSame) {
                return 'This email address is already used by another contact person of this supplier. Each contact person must have a unique email.';
            }
        }

        // Rule 3 – contact persons of other suppliers.
        $other = DB::table('vendor_addresses as a')
            ->join('vendors as v', 'v.id', '=', 'a.vendor_id')
            ->whereNull('v.deleted_at')
            ->whereRaw('lower(trim(a.email)) = ?', [$needle])
            ->when($vendorId, fn ($q) => $q->where('v.id', '!=', $vendorId))
            ->first(['v.client_id', 'v.company_name', 'v.vendor_code']);
        if ($other) {
            return self::otherSupplierMessage($other, $clientId);
        }

        // Rules 1 & 3 – other suppliers' primary email and New Supplier (p2p_suppliers) records.
        $ignore = [];
        if ($vendor) {
            $ignore[] = ['table' => 'vendors', 'id' => $vendorId];
            $ignore = array_merge($ignore, $vendor->sameEmailOwnerRows());
        }
        if ($conflict = EmailGuard::conflict('vendor', $needle, $clientId, $ignore)) {
            return EmailGuard::message($conflict);
        }

        return null;
    }

    private static function otherSupplierMessage(object $other, ?int $clientId): string
    {
        // Name the supplier only inside the same company – never reveal another tenant's data.
        if ($clientId !== null && (int) $other->client_id === (int) $clientId) {
            $name = trim($other->company_name . ($other->vendor_code ? " ({$other->vendor_code})" : ''));
            return "This email address is already used by a contact person of supplier {$name}. Please use a different address.";
        }

        return 'This email address is already used by another vendor or supplier in the system. Please use a different address.';
    }
}
