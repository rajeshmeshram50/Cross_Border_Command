<?php

namespace App\Support;

use App\Models\ClmSegment;
use App\Models\ClmSegmentRule;
use App\Models\SegmentDocUpload;

class SegmentGuard
{
    public static function names(?string $segment): array
    {
        if (!$segment) return [];
        return array_values(array_filter(
            array_map('trim', explode(',', $segment)),
            fn ($s) => $s !== ''
        ));
    }

    public static function forCustomers(array $customerIds): string
    {
        $ids = array_values(array_filter(array_map('intval', $customerIds)));
        if (empty($ids)) return '';

        $names = [];
        $seen  = [];
        foreach (\App\Models\Customer::whereIn('id', $ids)->pluck('segment') as $raw) {
            foreach (self::names($raw) as $name) {
                $key = mb_strtolower($name);
                if (isset($seen[$key])) continue;
                $seen[$key] = true;
                $names[] = $name;
            }
        }
        return implode(', ', $names);
    }

    public static function segmentsWithUploads(string $uploadableType, int $uploadableId, int $clientId, array $segmentNames): array
    {
        $blocked = [];
        $ownerIds = self::ownerIds($uploadableType, $uploadableId);
        self::warmDocKeys($clientId, $segmentNames, $ownerIds);

        foreach ($segmentNames as $name) {
            $name = trim($name);
            if ($name === '') continue;

            $keys = self::docKeys($clientId, $name, $ownerIds);
            if (empty($keys)) continue;

            $hasUpload = SegmentDocUpload::query()
                ->where('uploadable_type', $uploadableType)
                ->where('uploadable_id', $uploadableId)
                ->where('client_id', $clientId)
                ->where(function ($q) use ($keys) {
                    foreach ($keys as $key) {
                        [$cat, $code] = explode('|', $key, 2);
                        $q->orWhere(fn ($w) => $w->where('category', $cat)->where('doc_code', $code));
                    }
                })
                ->exists();

            if ($hasUpload) $blocked[] = $name;
        }

        return $blocked;
    }

    public static function docKeys(int $clientId, string $segmentName, array $ownerIds = []): array
    {
        $name = trim($segmentName);
        if ($name === '') return [];

        // Asked again for the same segment by each check of one save (product mapping, completed
        // docs, orphan docs): two queries each time. Same answer within the request.
        return \App\Support\RequestMemo::once(
            self::docKeysMemo($clientId, $name, $ownerIds),
            fn () => self::loadDocKeys($clientId, $name, $ownerIds),
        );
    }

    private static function docKeysMemo(int $clientId, string $name, array $ownerIds): string
    {
        return 'segguard:dockeys:' . $clientId . ':' . mb_strtolower(trim($name)) . ':' . implode(',', self::ids($ownerIds));
    }

    /**
     * docKeys() for several segments in two queries (their ids, then every rule of them), left
     * in the request memo for docKeys() to read: the orphan / blocked checks asked one segment at
     * a time, two queries each.
     */
    public static function warmDocKeys(int $clientId, array $names, array $ownerIds = []): void
    {
        $todo = [];
        foreach ($names as $n) {
            $n = trim((string) $n);
            if ($n !== '' && !\App\Support\RequestMemo::has(self::docKeysMemo($clientId, $n, $ownerIds))) $todo[mb_strtolower($n)] = $n;
        }
        if (!$todo) return;

        $idsByName = [];
        foreach ($todo as $k => $n) $idsByName[$k] = self::resolveIds($clientId, null, [$n], $ownerIds);
        $allIds = array_values(array_unique(array_merge(...array_values($idsByName))));

        $selBySeg = [];
        if ($allIds) {
            foreach (ClmSegmentRule::query()->where('client_id', $clientId)->whereIn('segment_id', $allIds)->get(['segment_id', 'doc_selections']) as $r) {
                $selBySeg[(int) $r->segment_id][] = $r->doc_selections;
            }
        }
        foreach ($todo as $k => $n) {
            $keys = [];
            foreach ($idsByName[$k] as $sid) {
                foreach ($selBySeg[$sid] ?? [] as $sel) {
                    $sel = is_array($sel) ? $sel : (json_decode((string) $sel, true) ?: []);
                    foreach ($sel as $cat => $codes) {
                        foreach (array_keys((array) $codes) as $code) $keys[] = $cat . '|' . (string) $code;
                    }
                }
            }
            \App\Support\RequestMemo::put(self::docKeysMemo($clientId, $n, $ownerIds), $idsByName[$k] ? array_values(array_unique($keys)) : []);
        }
    }

    private static function loadDocKeys(int $clientId, string $name, array $ownerIds): array
    {
        $segIds = self::resolveIds($clientId, null, [$name], $ownerIds);
        if (!$segIds) return [];

        $keys = [];
        foreach (ClmSegmentRule::query()->where('client_id', $clientId)->whereIn('segment_id', $segIds)->pluck('doc_selections') as $sel) {
            $sel = is_array($sel) ? $sel : (json_decode((string) $sel, true) ?: []);
            foreach ($sel as $cat => $codes) {
                foreach (array_keys((array) $codes) as $code) {
                    $keys[] = $cat . '|' . (string) $code;
                }
            }
        }
        return array_values(array_unique($keys));
    }

    private static function ownerIds(string $uploadableType, int $uploadableId): array
    {
        if (!in_array($uploadableType, [\App\Models\Customer::class, \App\Models\Consignee::class], true)) return [];
        return self::idsOf($uploadableType::withoutGlobalScopes()->find($uploadableId));
    }

    public static function uploadedDocKeys(string $uploadableType, int $uploadableId, int $clientId): array
    {
        return SegmentDocUpload::query()
            ->where('uploadable_type', $uploadableType)
            ->where('uploadable_id', $uploadableId)
            ->where('client_id', $clientId)
            ->get(['category', 'doc_code'])
            ->map(fn ($r) => $r->category . '|' . $r->doc_code)
            ->unique()->values()->all();
    }

    public const PI_IGNORED = ['cancelled'];

    public const QT_IGNORED = ['cancelled'];

    public const PO_COMMITTED = ['submitted', 'sent for sign', 'signed', 'approved'];

    public const SPI_COMMITTED = ['mapped', 'grn_pending', 'closed'];

    public static function removedNames(?string $oldSegment, ?string $newSegment): array
    {
        $old = self::names($oldSegment);
        $new = array_map('mb_strtolower', self::names($newSegment));
        return array_values(array_filter($old, fn ($s) => !in_array(mb_strtolower($s), $new, true)));
    }

    public static function vendorLockSources(int $vendorId, int $clientId): array
    {
        $po = self::vendorPoNamesQuery($vendorId, $clientId)->pluck('cs.name')->all();
        $spi = self::vendorSpiNamesQuery($vendorId, $clientId)->pluck('cs.name')->all();

        return ['po' => array_values(array_unique($po)), 'spi' => array_values(array_unique($spi))];
    }

    private static function vendorPoNamesQuery(int $vendorId, int $clientId)
    {
        return \Illuminate\Support\Facades\DB::table('p2p_purchase_orders as po')
            ->join('p2p_purchase_order_items as poi', 'poi.purchase_order_id', '=', 'po.id')
            ->join('products as p', 'p.id', '=', 'poi.product_id')
            ->join('clm_segments as cs', 'cs.id', '=', 'p.segment_id')
            ->where('po.client_id', $clientId)
            ->where('po.vendor_id', $vendorId)
            ->whereIn(\Illuminate\Support\Facades\DB::raw('LOWER(po.status)'), self::PO_COMMITTED)
            ->whereNull('po.deleted_at')
            ->distinct()
            ->select('cs.name');
    }

    private static function vendorSpiNamesQuery(int $vendorId, int $clientId)
    {
        return \Illuminate\Support\Facades\DB::table('p2p_supplier_invoices as spi')
            ->join('p2p_supplier_invoice_items as si', 'si.supplier_invoice_id', '=', 'spi.id')
            ->join('products as p', 'p.id', '=', 'si.product_id')
            ->join('clm_segments as cs', 'cs.id', '=', 'p.segment_id')
            ->where('spi.client_id', $clientId)
            ->where('spi.vendor_id', $vendorId)
            ->whereIn(\Illuminate\Support\Facades\DB::raw('LOWER(spi.status)'), self::SPI_COMMITTED)
            ->whereNull('spi.deleted_at')
            ->distinct()
            ->select('cs.name');
    }

    public static function vendorCommittedDocument(int $vendorId, int $clientId): ?string
    {
        if (self::vendorCommittedQuery('p2p_purchase_orders', self::PO_COMMITTED, $vendorId, $clientId)->exists()) return 'po';
        if (self::vendorCommittedQuery('p2p_supplier_invoices', self::SPI_COMMITTED, $vendorId, $clientId)->exists()) return 'spi';

        return null;
    }

    private static function vendorCommittedQuery(string $table, array $statuses, int $vendorId, int $clientId)
    {
        return \Illuminate\Support\Facades\DB::table($table)
            ->where('client_id', $clientId)
            ->where('vendor_id', $vendorId)
            ->whereIn(\Illuminate\Support\Facades\DB::raw('LOWER(status)'), $statuses)
            ->whereNull('deleted_at');
    }

    public static function lockedSegmentNames(string $partyType, int $partyId, int $clientId): array
    {
        if ($partyType === \App\Models\Vendor::class) {
            $src = self::vendorLockSources($partyId, $clientId);
            return array_values(array_unique(array_merge($src['po'], $src['spi'])));
        }

        $partyCol = $partyType === \App\Models\Consignee::class ? 'consignee_id'
            : ($partyType === \App\Models\Customer::class ? 'customer_id' : null);
        if ($partyCol === null) return [];

        $piNames = self::partyPiNamesQuery($partyCol, $partyId, $clientId)->pluck('cs.name')->all();
        $qtNames = self::partyQtNamesQuery($partyCol, $partyId, $clientId)->pluck('cs.name')->all();

        return array_values(array_unique(array_merge($piNames, $qtNames)));
    }

    private static function partyPiNamesQuery(string $partyCol, int $partyId, int $clientId)
    {
        return \Illuminate\Support\Facades\DB::table('proforma_invoices as pi')
            ->join('proforma_invoice_items as pii', 'pii.proforma_invoice_id', '=', 'pi.id')
            ->join('products as p', 'p.id', '=', 'pii.product_id')
            ->join('clm_segments as cs', 'cs.id', '=', 'p.segment_id')
            ->where('pi.client_id', $clientId)
            ->where('pi.' . $partyCol, $partyId)
            ->where(function ($q) {
                $q->whereNotIn('pi.status', self::PI_IGNORED)
                  ->orWhereExists(function ($s) {
                      $s->selectRaw('1')->from('shipment_orders as so')->whereColumn('so.proforma_invoice_id', 'pi.id');
                  });
            })
            ->distinct()
            ->select('cs.name');
    }

    private static function partyQtNamesQuery(string $partyCol, int $partyId, int $clientId)
    {
        return \Illuminate\Support\Facades\DB::table('quotations as q')
            ->join('quotation_items as qi', 'qi.quotation_id', '=', 'q.id')
            ->join('products as p', 'p.id', '=', 'qi.product_id')
            ->join('clm_segments as cs', 'cs.id', '=', 'p.segment_id')
            ->where('q.client_id', $clientId)
            ->where('q.' . $partyCol, $partyId)
            ->whereNotIn('q.status', self::QT_IGNORED)
            ->distinct()
            ->select('cs.name');
    }

    public static function blockedByCompletedDocs(string $partyType, int $partyId, int $clientId, array $removedNames): array
    {
        $removed = array_values(array_filter(array_map('trim', $removedNames), fn ($s) => $s !== ''));
        if (empty($removed)) return [];
        $locked = array_map('mb_strtolower', self::lockedSegmentNames($partyType, $partyId, $clientId));
        if (empty($locked)) return [];
        return array_values(array_filter($removed, fn ($s) => in_array(mb_strtolower($s), $locked, true)));
    }

    public static function productMappingSegmentNames(string $partyType, int $partyId, int $clientId): array
    {
        $q = self::productMappingNamesQuery($partyType, $partyId, $clientId);

        return $q ? $q->pluck('cs.name')->all() : [];
    }

    private static function productMappingNamesQuery(string $partyType, int $partyId, int $clientId)
    {
        if ($partyType === \App\Models\Vendor::class) {
            return \Illuminate\Support\Facades\DB::table('vendor_product_mappings as vpm')
                ->join('products as p', 'p.id', '=', 'vpm.product_id')
                ->join('clm_segments as cs', 'cs.id', '=', 'p.segment_id')
                ->where('vpm.vendor_id', $partyId)
                ->whereNull('vpm.deleted_at')
                ->whereNull('p.deleted_at')
                ->distinct()
                ->select('cs.name');
        }

        $leadCol = $partyType === \App\Models\Consignee::class ? 'consignee_id'
            : ($partyType === \App\Models\Customer::class ? 'customer_id' : null);
        if ($leadCol === null) return null;

        return \Illuminate\Support\Facades\DB::table('lead_products as lp')
            ->join('leads as l', 'l.id', '=', 'lp.lead_id')
            ->join('products as p', 'p.id', '=', 'lp.product_id')
            ->join('clm_segments as cs', 'cs.id', '=', 'p.segment_id')
            ->where('l.client_id', $clientId)
            ->where('l.' . $leadCol, $partyId)
            ->whereNull('l.deleted_at')
            ->whereNull('p.deleted_at')
            ->distinct()
            ->select('cs.name');
    }

    /**
     * lockedSegmentNames() and productMappingSegmentNames() of a customer / consignee in ONE round
     * trip (they were 3 queries): the same queries, each aggregated as a JSON column.
     *
     * @return array{locked: list<string>, product: list<string>}
     */
    public static function partyLocks(string $partyType, int $partyId, int $clientId): array
    {
        $partyCol = $partyType === \App\Models\Consignee::class ? 'consignee_id'
            : ($partyType === \App\Models\Customer::class ? 'customer_id' : null);
        if ($partyCol === null) {
            return [
                'locked' => self::lockedSegmentNames($partyType, $partyId, $clientId),
                'product' => self::productMappingSegmentNames($partyType, $partyId, $clientId),
            ];
        }

        $r = self::namesBatch([
            'pi' => self::partyPiNamesQuery($partyCol, $partyId, $clientId),
            'qt' => self::partyQtNamesQuery($partyCol, $partyId, $clientId),
            'product' => self::productMappingNamesQuery($partyType, $partyId, $clientId),
        ]);

        return [
            'locked' => array_values(array_unique(array_merge($r['pi'], $r['qt']))),
            'product' => $r['product'],
        ];
    }

    /**
     * Everything a vendor's show() reads from here, in ONE round trip (was 6 + 2 per segment):
     * vendorLockSources(), productMappingSegmentNames(), vendorCommittedDocument(), the vendor's
     * segments (vendor_segments × clm_segments, unscoped as show() read them) with docKeys() of
     * each, and uploadedDocKeys(). Same queries and same answers.
     *
     * @return array{po: list<string>, spi: list<string>, product: list<string>, committed: ?string, segment_doc_keys: array<string, list<string>>, uploaded: list<string>}
     */
    public static function vendorShowLocks(int $vendorId, int $clientId): array
    {
        $DB = \Illuminate\Support\Facades\DB::class;
        $q = $DB::query();
        foreach ([
            'po' => self::vendorPoNamesQuery($vendorId, $clientId),
            'spi' => self::vendorSpiNamesQuery($vendorId, $clientId),
            'product' => self::productMappingNamesQuery(\App\Models\Vendor::class, $vendorId, $clientId),
        ] as $key => $part) {
            $q->selectSub($DB::query()->fromSub($part, 't')->selectRaw("coalesce(json_agg(t.name), '[]')"), $key);
        }
        $q->selectSub(self::vendorCommittedQuery('p2p_purchase_orders', self::PO_COMMITTED, $vendorId, $clientId)->selectRaw('1')->limit(1), 'po_committed');
        $q->selectSub(self::vendorCommittedQuery('p2p_supplier_invoices', self::SPI_COMMITTED, $vendorId, $clientId)->selectRaw('1')->limit(1), 'spi_committed');

        // The vendor's segments; for each, docKeys(): the name resolved as resolveIds() does with no
        // branch and no preferred ids (client's or global row, branchless first, then lowest id),
        // then that segment's rules read through the model (tenant global scope included).
        $rules = ClmSegmentRule::query()->toBase()
            ->where('client_id', $clientId)
            ->whereColumn('clm_segment_rules.segment_id', 'rs.id')
            ->selectRaw("coalesce(json_agg(clm_segment_rules.doc_selections), '[]')");
        $segments = $DB::table('vendor_segments as vsg')->join('clm_segments as cs', 'cs.id', '=', 'vsg.segment_id')
            ->where('vsg.vendor_id', $vendorId)->select(['cs.id', 'cs.name']);
        $q->selectSub(
            $DB::query()->fromSub($segments, 'x')->selectRaw(
                "coalesce(json_agg(json_build_array(x.id, x.name, (
                    select (" . $rules->toSql() . ")
                    from clm_segments rs
                    where LOWER(TRIM(rs.name)) = LOWER(TRIM(x.name)) and (rs.client_id = ? or rs.client_id is null)
                    order by case when rs.branch_id is null then 1 else 2 end, rs.id
                    limit 1
                ))), '[]')",
                array_merge($rules->getBindings(), [$clientId])
            ),
            'segments'
        );
        $q->selectSub(
            SegmentDocUpload::query()->toBase()
                ->where('uploadable_type', \App\Models\Vendor::class)
                ->where('uploadable_id', $vendorId)
                ->where('client_id', $clientId)
                ->selectRaw("coalesce(json_agg(json_build_array(category, doc_code)), '[]')"),
            'uploaded'
        );

        $row = $q->first();

        $segmentDocKeys = [];
        foreach (json_decode($row->segments, true) as [$id, $name, $sels]) {
            $keys = [];
            if (trim((string) $name) !== '') {
                foreach ($sels ?? [] as $sel) {
                    $sel = is_array($sel) ? $sel : (json_decode((string) $sel, true) ?: []);
                    foreach ($sel as $cat => $codes) {
                        foreach (array_keys((array) $codes) as $code) {
                            $keys[] = $cat . '|' . (string) $code;
                        }
                    }
                }
            }
            $segmentDocKeys[(string) $id] = array_values(array_unique($keys));
        }

        return [
            'po' => array_values(array_unique(json_decode($row->po, true))),
            'spi' => array_values(array_unique(json_decode($row->spi, true))),
            'product' => json_decode($row->product, true),
            'committed' => $row->po_committed ? 'po' : ($row->spi_committed ? 'spi' : null),
            'segment_doc_keys' => $segmentDocKeys,
            'uploaded' => array_values(array_unique(array_map(fn ($r) => $r[0] . '|' . $r[1], json_decode($row->uploaded, true)))),
        ];
    }

    /** @param array<string, \Illuminate\Database\Query\Builder> $queries  each selecting one name column */
    private static function namesBatch(array $queries): array
    {
        $DB = \Illuminate\Support\Facades\DB::class;
        $q = $DB::query();
        foreach ($queries as $key => $part) {
            $q->selectSub($DB::query()->fromSub($part, 't')->selectRaw("coalesce(json_agg(t.name), '[]')"), $key);
        }
        $row = (array) $q->first();

        return array_map(fn ($json) => json_decode($json, true), $row);
    }

    public static function blockedByProductMapping(string $partyType, int $partyId, int $clientId, array $removedNames): array
    {
        $removed = array_values(array_filter(array_map('trim', $removedNames), fn ($s) => $s !== ''));
        if (empty($removed)) return [];
        $used = array_map('mb_strtolower', self::productMappingSegmentNames($partyType, $partyId, $clientId));
        if (empty($used)) return [];
        return array_values(array_filter($removed, fn ($s) => in_array(mb_strtolower($s), $used, true)));
    }

    public static function blockedByOrphanDocs(string $uploadableType, int $uploadableId, int $clientId, array $removedNames, array $remainingNames): array
    {
        $ownerIds = self::ownerIds($uploadableType, $uploadableId);
        $removed = array_values(array_filter(array_map('trim', $removedNames), fn ($s) => $s !== ''));
        if (empty($removed)) return [];
        self::warmDocKeys($clientId, array_merge($remainingNames, $removed), $ownerIds);

        $keepKeys = [];
        foreach ($remainingNames as $name) {
            $keepKeys = array_merge($keepKeys, self::docKeys($clientId, trim((string) $name), $ownerIds));
        }
        $keepKeys = array_flip($keepKeys);

        $blocked = [];
        foreach ($removed as $name) {
            $orphan = array_values(array_filter(self::docKeys($clientId, $name, $ownerIds), fn ($k) => !isset($keepKeys[$k])));
            if (empty($orphan)) continue;
            $hasUpload = SegmentDocUpload::query()
                ->where('uploadable_type', $uploadableType)
                ->where('uploadable_id', $uploadableId)
                ->where('client_id', $clientId)
                ->where(function ($q) use ($orphan) {
                    foreach ($orphan as $key) {
                        [$cat, $code] = explode('|', $key, 2);
                        $q->orWhere(fn ($w) => $w->where('category', $cat)->where('doc_code', $code));
                    }
                })
                ->exists();
            if ($hasUpload) $blocked[] = $name;
        }
        return $blocked;
    }

    public static function orphanUploads(string $uploadableType, int $uploadableId, int $clientId, array $removedNames, array $remainingNames)
    {
        $ownerIds = self::ownerIds($uploadableType, $uploadableId);
        $removed = array_values(array_filter(array_map('trim', $removedNames), fn ($s) => $s !== ''));
        if (empty($removed)) return collect();
        self::warmDocKeys($clientId, array_merge($remainingNames, $removed), $ownerIds);

        $keepKeys = [];
        foreach ($remainingNames as $name) {
            $keepKeys = array_merge($keepKeys, self::docKeys($clientId, trim((string) $name), $ownerIds));
        }
        $keepKeys = array_flip($keepKeys);

        $orphanKeys = [];
        foreach ($removed as $name) {
            foreach (self::docKeys($clientId, $name, $ownerIds) as $k) {
                if (!isset($keepKeys[$k])) $orphanKeys[$k] = true;
            }
        }
        if (empty($orphanKeys)) return collect();

        return SegmentDocUpload::query()
            ->where('uploadable_type', $uploadableType)
            ->where('uploadable_id', $uploadableId)
            ->where('client_id', $clientId)
            ->where(function ($q) use ($orphanKeys) {
                foreach (array_keys($orphanKeys) as $key) {
                    [$cat, $code] = explode('|', $key, 2);
                    $q->orWhere(fn ($w) => $w->where('category', $cat)->where('doc_code', $code));
                }
            })
            ->get();
    }

    public static function ids($ids): array
    {
        if (is_string($ids)) $ids = json_decode($ids, true);
        return array_values(array_unique(array_filter(array_map('intval', (array) $ids))));
    }

    public static function namesFor(array $ids): string
    {
        $ids = self::ids($ids);
        if (!$ids) return '';
        $byId = ClmSegment::withoutGlobalScopes()->whereIn('id', $ids)->pluck('name', 'id');
        return implode(', ', array_values(array_filter(array_map(fn ($id) => trim((string) ($byId[$id] ?? '')), $ids))));
    }

    public static function resolveIds(?int $clientId, ?int $branchId, array $names, array $prefer = [], ?string $tier = null): array
    {
        $prefer = self::ids($prefer);
        $tier = mb_strtolower(trim((string) $tier));
        $preferByName = [];
        if ($prefer) {
            // The same owner's ids are asked about once per segment name: read their names once.
            $rows = \App\Support\RequestMemo::once('segguard:prefer:' . implode(',', $prefer),
                fn () => ClmSegment::withoutGlobalScopes()->whereIn('id', $prefer)->get(['id', 'name'])->map(fn ($s) => [(int) $s->id, (string) $s->name])->all());
            foreach ($rows as [$id, $name]) {
                $preferByName[mb_strtolower(trim($name))][] = $id;
            }
        }
        $scope = ($clientId ?? 'n') . '|' . ($branchId ?? 'n') . '|' . $tier;
        self::$resolveMemo[$scope] ??= [];
        $memo = &self::$resolveMemo[$scope];

        $keys = [];
        foreach ($names as $name) {
            $key = mb_strtolower(trim((string) $name));
            if ($key !== '' && !isset($preferByName[$key]) && !array_key_exists($key, $memo)) {
                $keys[$key] = true;
            }
        }

        if ($keys) {
            $rows = ClmSegment::withoutGlobalScopes()
                ->whereIn(\Illuminate\Support\Facades\DB::raw('LOWER(TRIM(name))'), array_keys($keys))
                ->where(fn ($q) => $q->where('client_id', $clientId)->orWhereNull('client_id'))
                ->when($tier !== '', fn ($q) => $q->whereRaw('LOWER(TRIM(regulatory_status)) = ?', [$tier]))
                ->orderByRaw('CASE WHEN branch_id = ? THEN 0 WHEN branch_id IS NULL THEN 1 ELSE 2 END', [$branchId])
                ->orderBy('id')
                ->get(['id', 'name']);
            foreach ($rows as $r) {
                $k = mb_strtolower(trim((string) $r->name));
                if (!isset($memo[$k])) $memo[$k] = (int) $r->id;
            }
            foreach (array_keys($keys) as $k) $memo[$k] ??= null;
        }

        $out = [];
        foreach ($names as $name) {
            $key = mb_strtolower(trim((string) $name));
            if ($key === '') continue;
            $ids = $preferByName[$key] ?? (isset($memo[$key]) ? [$memo[$key]] : []);
            foreach ($ids as $id) if (!in_array($id, $out, true)) $out[] = $id;
        }
        return $out;
    }

    private static array $resolveMemo = [];

    public static function forgetResolved(): void
    {
        self::$resolveMemo = [];
    }

    public static function branchCatalogue($query, int $clientId, array $codes, ?int $branchId)
    {
        $query->where('client_id', $clientId)->whereIn('code', $codes);
        if ($branchId) {
            $query->where(fn ($q) => $q->where('branch_id', $branchId)->orWhereNull('branch_id'))
                ->orderByRaw('CASE WHEN branch_id IS NULL THEN 1 ELSE 0 END');
        }
        return $query->orderBy('id');
    }

    public static function tncMatches($tnc, $segment): bool
    {
        $ids = self::ids($tnc->segment_ids ?? []);
        if ($ids) return in_array((int) $segment->id, $ids, true);
        if (mb_strtolower(trim((string) $tnc->regulatory)) !== mb_strtolower(trim((string) $segment->regulatory_status))) return false;
        return in_array(mb_strtolower(trim((string) $segment->name)), array_map('mb_strtolower', self::names($tnc->segment)), true);
    }

    public static function idsOf($owner): array
    {
        if (!$owner) return [];
        $ids = self::ids($owner->segment_ids ?? []);
        if ($ids) return $ids;
        return self::resolveIds($owner->client_id ?? null, $owner->branch_id ?? null, self::names($owner->segment ?? null));
    }

    public static function idsForCustomers(array $customerIds): array
    {
        $out = [];
        foreach (\App\Models\Customer::whereIn('id', array_filter(array_map('intval', $customerIds)))->get() as $c) {
            foreach (self::idsOf($c) as $id) if (!in_array($id, $out, true)) $out[] = $id;
        }
        return $out;
    }

    public static function consigneeIds(array $customerIds, array $retainNames, $consignee): array
    {
        $ids = self::idsForCustomers($customerIds);
        if (!$retainNames) return $ids;
        $covered = array_map('mb_strtolower', self::names(self::namesFor($ids)));
        $missing = array_values(array_filter($retainNames, fn ($n) => !in_array(mb_strtolower(trim($n)), $covered, true)));
        if (!$missing) return $ids;
        $extra = self::resolveIds($consignee->client_id ?? null, $consignee->branch_id ?? null, $missing, self::ids($consignee->segment_ids ?? []));
        foreach ($extra as $id) if (!in_array($id, $ids, true)) $ids[] = $id;
        return $ids;
    }

    private static array $rowCache = [];

    /** Fill the rowsFor cache from segments already loaded (id, code, name, regulatory_status). */
    public static function primeRows(iterable $segments): void
    {
        foreach ($segments as $s) {
            self::$rowCache[(int) $s->id] = ['id' => (int) $s->id, 'code' => $s->code, 'name' => $s->name, 'regulatory_status' => $s->regulatory_status];
        }
    }

    public static function rowsFor(array $ids): array
    {
        $ids = self::ids($ids);
        if (!$ids) return [];
        $missing = array_values(array_filter($ids, fn ($id) => !array_key_exists($id, self::$rowCache)));
        if ($missing) {
            foreach ($missing as $id) self::$rowCache[$id] = null;
            foreach (ClmSegment::withoutGlobalScopes()->whereIn('id', $missing)->get(['id', 'code', 'name', 'regulatory_status']) as $s) {
                self::$rowCache[(int) $s->id] = ['id' => (int) $s->id, 'code' => $s->code, 'name' => $s->name, 'regulatory_status' => $s->regulatory_status];
            }
        }
        return array_values(array_filter(array_map(fn ($id) => self::$rowCache[$id] ?? null, $ids)));
    }

    public static function mergeRetained(?string $derivedSegment, array $retain): string
    {
        $names = self::names($derivedSegment);
        $seen  = array_map('mb_strtolower', $names);
        foreach ($retain as $name) {
            $name = trim($name);
            if ($name === '' || in_array(mb_strtolower($name), $seen, true)) continue;
            $names[] = $name;
            $seen[]  = mb_strtolower($name);
        }
        return implode(', ', $names);
    }
}
