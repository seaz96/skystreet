import { expect, test } from 'bun:test';
import { GpuTiming } from '../src/app/gpuTiming.ts';

function context() {

	let created = 0, deleted = 0, reads = 0;
	let available = false, disjoint = false;
	const gl = {
		QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2, CURRENT_QUERY: 3,
		getExtension: () => ( { TIME_ELAPSED_EXT: 4, GPU_DISJOINT_EXT: 5 } ),
		isContextLost: () => false,
		getParameter: () => disjoint,
		getQuery: () => null,
		createQuery: () => ( { id: ++ created } ),
		beginQuery: () => {}, endQuery: () => {},
		deleteQuery: () => { deleted ++; },
		getQueryParameter: ( _q: unknown, p: number ) => {

			if ( p === 1 ) return available;
			reads ++;
			return 2500000;

		},
	};
	return {
		timer: new GpuTiming( gl as unknown as WebGL2RenderingContext ),
		ready: () => { available = true; },
		disjoint: () => { disjoint = true; },
		counts: () => ( { created, deleted, reads } ),
	};

}

test( 'GPU timer bounds pending queries and never reads an unavailable result', () => {

	const c = context();
	for ( let i = 0; i < 20; i ++ ) { expect( c.timer.begin() ).toEqual( [] ); c.timer.end(); }
	expect( c.counts() ).toEqual( { created: 4, deleted: 0, reads: 0 } );
	c.ready();
	expect( c.timer.begin() ).toEqual( [ 2.5, 2.5, 2.5, 2.5 ] );
	c.timer.end();
	c.timer.clear();
	expect( c.counts() ).toEqual( { created: 5, deleted: 5, reads: 4 } );

} );

test( 'GPU timer discards disjoint results without reading them', () => {

	const c = context();
	c.timer.begin(); c.timer.end();
	c.disjoint();
	expect( c.timer.begin() ).toEqual( [] );
	c.timer.end(); c.timer.clear();
	expect( c.counts().reads ).toBe( 0 );
	expect( c.counts().deleted ).toBe( c.counts().created );

} );

test( 'GPU timer tolerates an unsupported extension', () => {

	const timer = new GpuTiming( { getExtension: () => null } as unknown as WebGL2RenderingContext );
	expect( timer.supported ).toBe( false );
	expect( timer.begin() ).toEqual( [] );
	timer.end(); timer.clear();

} );
