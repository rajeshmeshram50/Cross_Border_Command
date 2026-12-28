<?php

namespace App\Support;

use Illuminate\Database\Eloquent\Model;

/*
| CTC only. A counterparty on a CTC contract carries the signing contact picked in Add
| Counterparty (contact_name, contact_email, contact_phone, contact_designation). The contact
| placeholders of that party use the saved contact first and the master's primary address when
| a value is empty:
|   {{ns.contact_person}}  {{ns.phone}}  {{ns.email}}  {{ns.contact_designation}}
| for ns = customer / buyer, consignee, supplier.
|
| Runs before ClmSignatureController::replacePartyNamespaceTokens, which is shared with the
| other CLM documents and stays as it is: a token left in place here is filled there from the
| master, as before.
*/
final class CtcPartyContact
{
    private const NAMESPACES = [
        'Customer'  => ['customer', 'buyer'],
        'Consignee' => ['consignee'],
        'Vendor'    => ['supplier'],
    ];

    public static function apply(string $html, array $cp, Model $party, string $modelName): string
    {
        $namespaces = self::NAMESPACES[$modelName] ?? null;
        if (!$namespaces || (!str_contains($html, '{') && !str_contains($html, '&#'))) return $html;

        // Braces typed in the editor can arrive as entities; the shared replacer does the same.
        $html = str_replace(
            ['&#123;', '&#x7B;', '&#125;', '&#x7D;', '&lcub;', '&rcub;'],
            ['{',      '{',       '}',      '}',      '{',      '}'],
            $html,
        );

        $saved = static fn (string $key): string => is_scalar($cp[$key] ?? null) ? trim((string) $cp[$key]) : '';

        // Saved contact first. An empty one is left for the shared replacer (master fallback).
        $values = array_filter([
            'contact_person' => $saved('contact_name'),
            'phone'          => $saved('contact_phone'),
            'email'          => $saved('contact_email'),
        ], fn ($v) => $v !== '');

        // contact_designation is CTC only, so the master fallback is done here.
        $designation = $saved('contact_designation');
        if ($designation === '') {
            $addr = $party->primaryAddress ?? null;
            $designation = trim((string) ($modelName === 'Vendor' ? ($addr?->designation ?? '') : ($addr?->cp_designation ?? '')));
        }
        $values['contact_designation'] = $designation;

        foreach ($namespaces as $ns) {
            foreach ($values as $field => $value) {
                $pattern = '/\{\{\s*' . preg_quote($ns, '/') . '\s*\.\s*' . preg_quote($field, '/') . '\s*\}\}/iu';
                $html = preg_replace($pattern, e($value), $html);
            }
        }
        return $html;
    }
}
