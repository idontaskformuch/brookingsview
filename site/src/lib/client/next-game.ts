/** /sports/<team>/ in the browser (lib/home-team-page.ts writes it inline): the visitor's clock decides which game is next. */

/** Shows the first written game that is not over; with none left, none. */
export const NEXT_SCRIPT = `<script>(function(){var s=[].slice.call(document.querySelectorAll('[data-ht-next]')),n=Date.now(),f=false;s.forEach(function(e){var o=e.getAttribute('data-over');var on=!f&&(!o||Date.parse(o)>n);e.hidden=!on;if(on)f=true;});})();</script>`;
