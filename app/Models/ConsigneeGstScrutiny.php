<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class ConsigneeGstScrutiny extends Model
{
    use SoftDeletes;

    protected $table = 'consignee_gst_scrutiny';

    protected $fillable = [
        'consignee_id', 'created_by',
        'gst_number', 'status', 'last_filing_date',
        'prev_non_gst_2a_invoice', 'red_flags',
    ];

    protected $casts = [
        'last_filing_date' => 'date',
    ];

    public function consignee(): BelongsTo
    {
        return $this->belongsTo(Consignee::class);
    }
}
