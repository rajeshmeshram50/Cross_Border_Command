<?php

namespace App\Services\Sales;

use App\Models\Consignee;
use App\Models\ConsigneeAddress;
use App\Models\Customer;
use App\Models\CustomerAddress;

/**
 * The branch's existing legal names, GST numbers, main emails and main phones, read once
 * for a whole bulk import (four queries) instead of four queries per row.
 *
 * CustomerForm / ConsigneeForm ask has() in their duplicate rules: null means no index is
 * active (a normal Add / Edit), so they run their own query exactly as before. Only a
 * create (no record id to ignore) uses it.
 */
final class PartyBulkIndex
{
    private static ?array $sets = null;

    /** Run $fn with the index of $party's records in the branch that match the file's values. */
    public static function with(string $party, $clientId, $branchId, array $values, callable $fn): mixed
    {
        $prev = self::$sets;
        self::$sets = self::load($party, $clientId, $branchId, $values);
        try {
            return $fn();
        } finally {
            self::$sets = $prev;
        }
    }

    /** null: no index (query instead). true / false: the value is / is not taken in the branch. */
    public static function has(string $set, ?string $value): ?bool
    {
        if (self::$sets === null) return null;
        return isset(self::$sets[$set][self::key($set, $value)]);
    }

    public static function active(): bool
    {
        return self::$sets !== null;
    }

    /** Values from rows imported earlier in the same file count as taken too. */
    public static function add(string $set, ?string $value): void
    {
        if (self::$sets !== null) self::$sets[$set][self::key($set, $value)] = true;
    }

    private static function key(string $set, ?string $value): string
    {
        $v = trim((string) $value);
        return match ($set) {
            'legal' => mb_strtolower($v),
            'gst'   => strtoupper($v),
            default => (string) $value,   // email / phone: compared exactly, as the single-row rules do
        };
    }

    /**
     * @param array{legal?: string[], gst?: string[], email?: string[], phone?: string[]} $values
     */
    private static function load(string $party, $clientId, $branchId, array $values): array
    {
        $customer = $party === 'customer';
        $model    = $customer ? Customer::class : Consignee::class;
        $address  = $customer ? CustomerAddress::class : ConsigneeAddress::class;
        $fk       = $customer ? 'customer_id' : 'consignee_id';
        $table    = $customer ? 'customers' : 'consignees';

        $scope = function ($q) use ($clientId, $branchId, $table) {
            $q->whereNull("{$table}.deleted_at");
            $clientId === null ? $q->whereNull("{$table}.client_id") : $q->where("{$table}.client_id", $clientId);
            $branchId === null ? $q->whereNull("{$table}.branch_id") : $q->where("{$table}.branch_id", $branchId);
        };
        $vals = fn (string $k) => array_values(array_unique(array_filter(array_map('strval', $values[$k] ?? []), fn ($v) => trim($v) !== '')));
        $set  = fn (iterable $rows, string $k) => array_fill_keys(array_map(fn ($v) => self::key($k, $v), is_array($rows) ? $rows : iterator_to_array($rows)), true);

        $out = ['legal' => [], 'gst' => [], 'email' => [], 'phone' => []];

        if ($legal = array_map(fn ($v) => mb_strtolower(trim($v)), $vals('legal'))) {
            foreach (array_chunk($legal, 1000) as $chunk) {
                $out['legal'] += $set($model::query()->withoutGlobalScopes()->where($scope)
                    ->whereIn(\DB::raw("LOWER({$table}.legal_name)"), $chunk)->pluck('legal_name')->all(), 'legal');
            }
        }
        if ($gst = array_map(fn ($v) => strtoupper(trim($v)), $vals('gst'))) {
            foreach (array_chunk($gst, 1000) as $chunk) {
                $q = $model::query()->withoutGlobalScopes()->where($scope)->whereIn('gst_number', $chunk);
                // Same-as-Customer consignees carry their customer's GST: not a clash (ConsigneeForm).
                if (!$customer) $q->where('same_as_customer', false);
                $out['gst'] += $set($q->pluck('gst_number')->all(), 'gst');
            }
        }
        if ($email = $vals('email')) {
            foreach (array_chunk($email, 1000) as $chunk) {
                $out['email'] += $set($model::query()->withoutGlobalScopes()->where($scope)
                    ->whereIn('primary_email', $chunk)->pluck('primary_email')->all(), 'email');
            }
        }
        if ($phone = $vals('phone')) {
            foreach (array_chunk($phone, 1000) as $chunk) {
                $out['phone'] += $set($address::query()
                    ->join($table, "{$table}.id", '=', ($customer ? 'customer_addresses' : 'consignee_addresses') . ".{$fk}")
                    ->where($scope)->where('is_primary', true)
                    ->whereIn('cp_contact', $chunk)->pluck('cp_contact')->all(), 'phone');
            }
        }

        return $out;
    }
}
