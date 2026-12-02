<?php

use App\Support\FixedVendorTypes;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Supplier Types keep only the 10 fixed values (bug #125). Every other row in
 * master_vendor_types — tenant-created types such as "Services", and any
 * stray global row — is removed. Suppliers on a removed row move to a fixed
 * type first, so vendors.vendor_type_id never points at a deleted row:
 *   1. the explicit picks below (agreed per supplier);
 *   2. else the fixed type with the same name ("Material / Goods");
 *   3. else by the removed row's kind: material → Material/ Goods,
 *      logistics → FFD/ Transporter, services → Soft Service Provider.
 */
return new class extends Migration
{
    /** "client|branch|vendor_code" => fixed type name, for suppliers on a removed
     *  type. Vendor codes repeat across branches, so the branch is part of the key. */
    private const PICKS = [
        '2|7|S-002' => 'Material/ Goods',        // S.M. Plast
        '2|6|S-008' => 'FFD/ Transporter',       // Logistics
        '2|6|S-003' => 'Soft Service Provider',  // EverPeak Global Pvt. Ltd.
    ];

    private const BY_KIND = [
        'material'  => 'Material/ Goods',
        'logistics' => 'FFD/ Transporter',
        'services'  => 'Soft Service Provider',
    ];

    public function up(): void
    {
        DB::transaction(function () {
            $fixed   = FixedVendorTypes::sync();          // norm(name) => id
            $keepIds = array_values($fixed);
            $idFor   = fn (string $name) => $fixed[FixedVendorTypes::norm($name)];

            $removed = DB::table('master_vendor_types')->whereNotIn('id', $keepIds)->get(['id', 'name', 'kind']);

            foreach ($removed as $row) {
                $fallback = $fixed[FixedVendorTypes::norm($row->name)]
                    ?? $idFor(self::BY_KIND[$row->kind ?? ''] ?? 'Material/ Goods');

                $vendors = DB::table('vendors')->where('vendor_type_id', $row->id)->get(['id', 'client_id', 'branch_id', 'vendor_code']);
                foreach ($vendors as $v) {
                    $pick = self::PICKS[$v->client_id . '|' . $v->branch_id . '|' . $v->vendor_code] ?? null;
                    DB::table('vendors')->where('id', $v->id)->update([
                        'vendor_type_id' => $pick ? $idFor($pick) : $fallback,
                        'updated_at'     => now(),
                    ]);
                }
            }

            DB::table('master_vendor_types')->whereNotIn('id', $keepIds)->delete();
        });
    }

    /** The removed rows were tenant duplicates / extras; they are not recreated. */
    public function down(): void
    {
    }
};
