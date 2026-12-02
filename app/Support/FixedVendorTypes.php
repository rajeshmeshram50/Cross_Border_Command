<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * The fixed Supplier Types (master_vendor_types). These are the only values the
 * Supplier Type dropdown offers; the master is locked (no new types). Each is
 * tied to a supplier category — kind / service_type / classification — that
 * the Supplier forms, Purchase Orders and Supplier Invoices depend on.
 *
 * Shared by the migration that keeps only these rows and by MasterDataSeeder,
 * so the database, the migration and the seeder always hold the same list.
 */
class FixedVendorTypes
{
    /** name => [kind, service_type, classification] */
    public const LIST = [
        'Material/ Goods'       => ['material',  null,                null],
        'FFD/ Transporter'      => ['logistics', null,                null],
        'Soft Service Provider' => ['services',  'soft_digital',      null],
        'Trackable Services'    => ['services',  'self_consumable',   'trackable'],
        'Consumable Services'   => ['services',  'self_consumable',   'consumable'],
        'Professional Services' => ['services',  'other_operational', 'professional'],
        'Utility Services'      => ['services',  'other_operational', 'utility'],
        'Facility Services'     => ['services',  'other_operational', 'facility'],
        'Maintenance Services'  => ['services',  'other_operational', 'maintenance'],
        'Outsourcing Services'  => ['services',  'other_operational', 'outsourcing'],
    ];

    /** "Material / Goods", "material/goods" and "Material/ Goods" all compare equal. */
    public static function norm(?string $name): string
    {
        $n = mb_strtolower(trim((string) $name));
        $n = preg_replace('/\s*\/\s*/', '/', $n);
        return preg_replace('/\s+/', ' ', $n);
    }

    /**
     * Upsert the fixed rows as global (no client / branch) system types,
     * matched on the normalised name. Returns normalised name => id.
     */
    public static function sync(): array
    {
        $now = now();
        $ids = [];

        $globals = DB::table('master_vendor_types')
            ->whereNull('client_id')->whereNull('branch_id')
            ->get(['id', 'name']);

        foreach (self::LIST as $name => [$kind, $serviceType, $classification]) {
            $existing = $globals->first(fn ($g) => self::norm($g->name) === self::norm($name));

            $payload = [
                'name'           => $name,
                'kind'           => $kind,
                'service_type'   => $serviceType,
                'classification' => $classification,
                'status'         => 'Active',
                'is_system'      => true,
                'updated_at'     => $now,
            ];

            if ($existing) {
                DB::table('master_vendor_types')->where('id', $existing->id)->update($payload);
                $ids[self::norm($name)] = (int) $existing->id;
            } else {
                $ids[self::norm($name)] = (int) DB::table('master_vendor_types')->insertGetId($payload + [
                    'client_id'  => null,
                    'branch_id'  => null,
                    'created_at' => $now,
                ]);
            }
        }

        return $ids;
    }
}
