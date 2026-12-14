export type Language = 'en' | 'es'
export type Copy = Record<Language, string>
export const copy = (en: string, es: string): Copy => ({ en, es })

// Demo scripts only. No instructions to operate a switch, breaker or shutoff.
const water = copy(
  'Stay away from the water and wet electrical equipment. Do not touch switches or plugs near it. If there is immediate danger, call 911 from a safe place.',
  'Aléjese del agua y de los equipos eléctricos mojados. No toque interruptores ni enchufes cercanos. Si hay peligro inmediato, llame al 911 desde un lugar seguro.',
)
const heat = copy(
  'If the home is unsafe, move to a safe place. If anyone is in immediate danger, call 911.',
  'Si la vivienda no es segura, vaya a un lugar seguro. Si alguien está en peligro inmediato, llame al 911.',
)
export const scripts = {
  GAS_EVACUATE: copy(
    'Leave the building now. Avoid switches, flames and phones inside. Once well away, call 911. I cannot call for you.',
    'Salga del edificio ahora. No use interruptores, fuego ni teléfonos dentro. Cuando esté lejos, llame al 911. No puedo llamar por usted.',
  ),
  FIRE_EVACUATE: copy(
    'Get outside if you can safely do so. Stay out and call 911 now. I cannot call for you.',
    'Salga si puede hacerlo sin peligro. No vuelva a entrar y llame al 911 ahora. No puedo llamar por usted.',
  ),
  CO_EVACUATE: copy(
    'Get everyone outside into fresh air immediately. Call 911 from outside and stay out. I cannot call for you.',
    'Salgan todos al aire libre de inmediato. Llame al 911 desde afuera y no vuelva a entrar. No puedo llamar por usted.',
  ),
  EMERGENCY_911: copy(
    'Call 911 now from a safe place. I cannot place that call for you.',
    'Llame al 911 ahora desde un lugar seguro. No puedo llamar por usted.',
  ),
  ELECTRICAL_DANGER: copy(
    'Move away from the electrical hazard. Do not touch it. Call 911 from a safe place. I cannot call for you.',
    'Aléjese del peligro eléctrico. No lo toque. Llame al 911 desde un lugar seguro. No puedo llamar por usted.',
  ),
  WATER_ELECTRICAL: water,
  WATER_ACTIVE: water,
  WATER_MINOR: water,
  HEAT_OUT_COLD: heat,
  HEAT_OUT_VULNERABLE: heat,
  HEAT_OUT_MILD: heat,
  HEAT_RISK: heat,
  SECURITY_DOOR: copy(
    'Stay somewhere safe. Call 911 if anyone is in immediate danger.',
    'Quédese en un lugar seguro. Llame al 911 si alguien corre peligro inmediato.',
  ),
  SEWAGE: copy(
    'Stay away from the affected area and avoid contact with the wastewater.',
    'Aléjese del área afectada y evite el contacto con las aguas residuales.',
  ),
  POWER_BUILDING: copy(
    'Stay clear of damaged electrical equipment. I’ll flag this for a utility check.',
    'Aléjese de equipos eléctricos dañados. Pediré que revisen el suministro.',
  ),
  NO_WATER_BUILDING: copy(
    'I’ll flag the loss of water service for the building.',
    'Informaré del corte de agua del edificio.',
  ),
  NO_TOILET: copy(
    'I’ll flag that there is no working toilet.',
    'Indicaré que no hay ningún inodoro que funcione.',
  ),
  LOCKOUT: copy(
    'I can’t give out access codes. The office must verify identity before arranging access.',
    'No puedo dar códigos de acceso. La oficina debe verificar la identidad antes de facilitar la entrada.',
  ),
  ROUTINE: copy(
    'I’ll log this for the office at 8 AM. Nobody needs to be woken tonight.',
    'Lo registraré para la oficina a las ocho de la mañana. No hace falta despertar a nadie esta noche.',
  ),
  PRIORITY: copy(
    'I’ll flag this for priority review when the office opens at 8 AM.',
    'Lo marcaré como prioritario para cuando abra la oficina a las ocho de la mañana.',
  ),
  UNCERTAIN: copy(
    'Stay clear of the area. Call 911 if there is immediate danger. I’ll flag this for urgent review.',
    'Aléjese del área. Llame al 911 si hay peligro inmediato. Pediré una revisión urgente.',
  ),
}
export type ScriptId = keyof typeof scripts
