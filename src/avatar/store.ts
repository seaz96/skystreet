export interface SavedAvatar { name: string; blob: Blob }

// Separate database: do not upgrade or block existing maps/mod stores.
async function transact( mode: IDBTransactionMode, value?: SavedAvatar | null ): Promise<SavedAvatar | undefined> {

	const db = await new Promise<IDBDatabase>( ( resolve, reject ) => {

		const request = indexedDB.open( 'skystreet-avatar', 1 );
		request.onupgradeneeded = () => request.result.createObjectStore( 'avatar' );
		request.onsuccess = () => resolve( request.result );
		request.onerror = () => reject( request.error );

	} );
	try {

		return await new Promise<SavedAvatar | undefined>( ( resolve, reject ) => {

			const tx = db.transaction( 'avatar', mode ), store = tx.objectStore( 'avatar' );
			const request = value === undefined ? store.get( 'current' ) : value === null ? store.delete( 'current' ) : store.put( value, 'current' );
			tx.oncomplete = () => resolve( value === undefined ? request.result : undefined );
			tx.onerror = tx.onabort = () => reject( tx.error || new Error( 'Не удалось сохранить модель.' ) );

		} );

	} finally { db.close(); }

}

export const readAvatar = () => transact( 'readonly' );
export const saveAvatar = ( value: SavedAvatar | null ) => transact( 'readwrite', value );
