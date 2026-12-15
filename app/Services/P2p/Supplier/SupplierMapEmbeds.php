<?php

namespace App\Services\P2p\Supplier;

use App\Services\P2p\ServiceSupplierMapping;

/**
 * The relations behind the supplier's mapped products / services screens, as
 * EmbeddedRelations specs: read inside the supplier's own query instead of one
 * query per relation. Columns are those the rows read (vendorCard(), row(),
 * the service rows); numeric and timestamp columns as text, as PDO returns them.
 */
final class SupplierMapEmbeds
{
    /** ServiceSupplierMapping::VENDOR_WITH: primary address (state, country) and the supplier types. */
    public const VENDOR = [
        'primaryAddress' => ['cols' => ['id', 'vendor_id', 'country_id', 'state_id', 'state_code', 'city', 'contact_name', 'contact_no', 'email', 'designation'],
                             'with' => ['state' => ['cols' => ['id', 'name']], 'country' => ['cols' => ['id', 'name']]]],
        'vendorType'     => ['cols' => ['id', 'name', 'kind', 'service_type', 'classification']],
        'vendorTypes'    => ['cols' => ['id', 'name', 'kind', 'service_type', 'classification']],
    ];

    /** The mapped products with SupplierProductMapping::ROW_WITH. */
    public const PRODUCT_ROWS = [
        'productMappings' => [
            'cols' => ['id', 'vendor_id', 'product_id', 'batch_serial_lot', 'origin', 'currency_code', 'purchase_price:text', 'exchange_rate:text',
                'gst_percentage:text', 'gst_amount:text', 'total_amount:text', 'inr_amount:text', 'created_at:text'],
            'with' => ['product' => [
                'cols' => ['id', 'product_code', 'name', 'generic_name', 'primary_image', 'haz_type', 'haz_class_id', 'uom_id', 'hsn_id', 'segment_id', 'status'],
                'with' => [
                    'hsn'      => ['cols' => ['id', 'hsn_code']],
                    'segment'  => ['cols' => ['id', 'code', 'name', 'regulatory_status']],
                    'hazClass' => ['cols' => ['id', 'name']],
                    'uom'      => ['cols' => ['id', 'title', 'short_code']],
                ],
            ]],
        ],
    ];

    /**
     * The supplier's service mappings the user can see (services() scope), optionally
     * only the active ones; with the service details the rows show ($catalogue: hsn,
     * segment and uom too, as the Map Service tab lists them).
     */
    public static function services($user, bool $activeOnly, bool $catalogue): array
    {
        $visible = (new ServiceSupplierMapping())->services($user)->select('id');
        $service = ['cols' => ['id', 'code', 'name', 'service_type', 'classification', 'status', 'category_id', 'hsn_id', 'segment_id', 'uom_id'],
            'with' => ['category' => ['cols' => ['id', 'name']]]];
        if ($catalogue) {
            $service['with'] += [
                'hsn'     => ['cols' => ['id', 'hsn_code']],
                'segment' => ['cols' => ['id', 'code', 'name', 'regulatory_status']],
                'uom'     => ['cols' => ['id', 'title', 'short_code']],
            ];
        }

        return ['serviceMappings' => [
            'cols'  => ['id', 'service_id', 'vendor_id', 'origin', 'currency_code', 'price:text', 'exchange_rate:text', 'gst_id', 'gst_percentage:text',
                'gst_amount:text', 'total_amount:text', 'inr_amount:text', 'remarks', 'status', 'created_at:text'],
            'where' => fn ($q) => $q->whereIn('p2p_service_suppliers.service_id', $visible)
                ->when($activeOnly, fn ($w) => $w->where('p2p_service_suppliers.status', 'active')),
            'with'  => ['service' => $service],
        ]];
    }
}
