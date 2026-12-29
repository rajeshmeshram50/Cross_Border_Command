<?php

namespace App\Services\Sales;

use App\Models\Consignee;
use App\Models\Customer;
use App\Support\SegmentGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Customer ⇄ Consignee mapping (the consignee_customer pivot), used from both sides:
 *   POST   /consignees/{id}/map-customer          POST   /customers/{id}/map-consignees
 *   DELETE /consignees/{id}/customers/{customer}  DELETE /customers/{id}/consignees/{consignee}
 */
final class ConsigneeLinks
{
    /** Sales documents that pin a (customer, consignee) pair. */
    private const PAIR_TABLES = ['leads' => 'lead', 'quotations' => 'quotation', 'proforma_invoices' => 'proforma invoice'];

    /** @throws ValidationException */
    public static function map(Consignee $consignee, Customer $customer): void
    {
        // A client admin sees every branch — a mapping must still stay inside one client + branch.
        if ((string) $consignee->client_id !== (string) $customer->client_id || (string) $consignee->branch_id !== (string) $customer->branch_id) {
            throw ValidationException::withMessages([
                'customer_id' => ["“{$customer->company_name}” and “{$consignee->company_name}” belong to different branches and can't be mapped."],
            ]);
        }

        // Both callers load the customer with its main contact: its country is read from it, not queried again.
        $known = $customer->relationLoaded('primaryAddress')
            ? [(int) $customer->id => ['name' => (string) $customer->company_name, 'country' => $customer->primaryAddress?->country, 'emails' => []]]
            : null;
        ConsigneeForm::assertCountryCompatible(optional($consignee->primaryAddress)->country, [(int) $customer->id], $known);

        if ($consignee->customers()->whereKey($customer->id)->exists()) {
            throw ValidationException::withMessages([
                'customer_id' => ["“{$customer->company_name}” is already mapped to “{$consignee->company_name}”."],
            ]);
        }

        DB::transaction(function () use ($consignee, $customer) {
            // Not mapped yet (checked just above), so a plain insert: syncWithoutDetaching read the pivot again first.
            $consignee->customers()->attach($customer->id);
            self::resyncSegments($consignee);
        });
    }

    /** @throws ValidationException */
    public static function unmap(Consignee $consignee, Customer $customer): void
    {
        $mapped = $consignee->customers()->pluck('customers.id')->map(fn ($i) => (int) $i)->all();

        if (!in_array((int) $customer->id, $mapped, true)) {
            throw ValidationException::withMessages([
                'customer_id' => ["“{$customer->company_name}” is not mapped to “{$consignee->company_name}”."],
            ]);
        }
        if (count($mapped) === 1) {
            throw ValidationException::withMessages([
                'customer_id' => ["“{$consignee->company_name}” must stay mapped to at least one customer. Map another customer first, or delete the consignee."],
            ]);
        }
        if ($consignee->same_as_customer && (int) $consignee->customer_id === (int) $customer->id) {
            throw ValidationException::withMessages([
                'customer_id' => ["“{$consignee->company_name}” is the Same-as-Customer copy of “{$customer->company_name}” and can't be unmapped from it."],
            ]);
        }
        if ($used = self::pairUsage((int) $customer->id, (int) $consignee->id)) {
            throw ValidationException::withMessages([
                'customer_id' => ["Can't unmap — “{$customer->company_name}” with “{$consignee->company_name}” is used on " . implode(', ', $used) . '.'],
            ]);
        }

        DB::transaction(function () use ($consignee, $customer, $mapped) {
            $consignee->customers()->detach($customer->id);
            if ((int) $consignee->customer_id === (int) $customer->id) {
                $rest = array_values(array_diff($mapped, [(int) $customer->id]));
                $consignee->update(['customer_id' => $rest[0]]);
            }
            self::resyncSegments($consignee->fresh());
        });
    }

    /** e.g. ["2 leads", "1 quotation"] — empty when the pair is free. */
    public static function pairUsage(int $customerId, int $consigneeId): array
    {
        // The three counts in one round trip. It asked the schema first (hasTable / hasColumn:
        // 9 catalogue queries per unmap); the tables are fixed, and only leads is soft-deleted
        // (its model's SoftDeletes), so that is read from the models instead.
        $q = DB::query();
        foreach (self::PAIR_TABLES as $table => $label) {
            $sub = DB::table($table)->selectRaw('count(*)')
                ->where('customer_id', $customerId)
                ->where('consignee_id', $consigneeId);
            if (in_array(\Illuminate\Database\Eloquent\SoftDeletes::class, class_uses_recursive(self::PAIR_MODELS[$table]), true)) {
                $sub->whereNull('deleted_at');
            }
            $q->selectSub($sub, $table);
        }
        $row = (array) $q->first();

        $out = [];
        foreach (self::PAIR_TABLES as $table => $label) {
            $n = (int) ($row[$table] ?? 0);
            if ($n) $out[] = $n . ' ' . $label . ($n === 1 ? '' : 's');
        }
        return $out;
    }

    private const PAIR_MODELS = ['leads' => \App\Models\Lead::class, 'quotations' => \App\Models\Quotation::class, 'proforma_invoices' => \App\Models\ProformaInvoice::class];

    /**
     * A consignee's segments are the union of its customers' segments; segments that
     * already carry documents / product mappings on the consignee are kept.
     */
    public static function resyncSegments(Consignee $consignee): void
    {
        $custIds = $consignee->customers()->pluck('customers.id')->all();
        $derived = SegmentGuard::forCustomers($custIds);
        $removed = SegmentGuard::removedNames($consignee->segment, $derived);

        $keep = array_values(array_unique(array_merge(
            SegmentGuard::blockedByProductMapping(Consignee::class, (int) $consignee->id, (int) $consignee->client_id, $removed),
            SegmentGuard::blockedByCompletedDocs(Consignee::class, (int) $consignee->id, (int) $consignee->client_id, $removed),
            SegmentGuard::blockedByOrphanDocs(Consignee::class, (int) $consignee->id, (int) $consignee->client_id, $removed, SegmentGuard::names($derived)),
        )));

        $segment = SegmentGuard::mergeRetained($derived, $keep);
        $ids     = SegmentGuard::consigneeIds($custIds, $keep, $consignee);

        $consignee->update([
            'segment'     => $segment !== '' ? $segment : null,
            'segment_ids' => $ids ?: null,
        ]);
    }
}
