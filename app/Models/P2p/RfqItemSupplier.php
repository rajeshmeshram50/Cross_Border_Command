<?php

namespace App\Models\P2p;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class RfqItemSupplier extends Model
{
    use SoftDeletes;

    protected $table = 'p2p_rfq_item_suppliers';

    protected $fillable = [
        'client_id', 'rfq_item_id', 'vendor_id',
        'origin', 'currency_code', 'exchange_rate', 'price', 'gst_percentage', 'gst_type',
        'cgst_amount', 'sgst_amount', 'igst_amount', 'gst_amount', 'total_amount', 'inr_amount',
        'price_valid_till', 'mapped_by',
    ];

    protected $casts = [
        'price_valid_till' => 'date',
    ];
}
