<?php

namespace App\Support;

/*
| Applicable Party is stored short ("Buyer", "Supplier-Trackable") but the list shows a
| label ("Customer", "Trackable Services"), so a search for what is on screen found nothing.
| Mirrors resources/js/pages/clm/document-masters/tradeDocParty.ts - keep the two in step.
*/
class ClmPartyLabels
{
    /** Stored value => the label the list shows. Legacy values keep their old names. */
    public const LABELS = [
        'Buyer'                      => 'Customer',
        'Consignee'                  => 'Consignee',
        'Supplier-Material / Goods'  => 'Material / Goods',
        'Supplier-FFD / Transporter' => 'FFD / Transporter',
        'Supplier-Soft Service'      => 'Soft Service Provider',
        'Supplier-Trackable'         => 'Trackable Services',
        'Supplier-Consumable'        => 'Consumable Services',
        'Supplier-Professional'      => 'Professional Services',
        'Supplier-Utility'           => 'Utility Services',
        'Supplier-Facility'          => 'Facility Services',
        'Supplier-Maintenance'       => 'Maintenance Services',
        'Supplier-Outsourcing'       => 'Outsourcing Services',
        'Supplier'                   => 'Supplier',
        'Supplier-Material'          => 'Material',
        'Supplier-Logistic'          => 'Logistic',
        'Supplier-Services'          => 'Services',
        'Supplier-Tech'              => 'Tech',
        'Supplier-Advisory'          => 'Advisory',
        'Supplier-Strategic Risk'    => 'Strategic Risk',
    ];

    /** Stored values whose on-screen label contains the term; the stored text is matched separately. */
    public static function storedValuesMatching(string $term): array
    {
        $term = trim($term);
        if ($term === '') return [];
        $hits = [];
        foreach (self::LABELS as $stored => $label) {
            if (mb_stripos($label, $term) !== false && mb_stripos($stored, $term) === false) {
                $hits[] = $stored;
            }
        }
        return $hits;
    }
}
