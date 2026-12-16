<?php

namespace App\Services\P2p\Supplier;

use App\Models\Vendor;

/** Next supplier code (S-001, S-002 …) per client + branch, deleted rows included. */
final class SupplierCode
{
    public static function next(?int $clientId, ?int $branchId = null): string
    {
        $codes = Vendor::withTrashed()
            ->where('client_id', $clientId)
            ->when(
                $branchId === null,
                fn ($q) => $q->whereNull('branch_id'),
                fn ($q) => $q->where('branch_id', $branchId)
            )
            ->pluck('vendor_code');

        $max = 0;
        foreach ($codes as $code) {
            if ($code && preg_match('/(\d+)$/', (string) $code, $m)) {
                $max = max($max, (int) $m[1]);
            }
        }
        return 'S-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
